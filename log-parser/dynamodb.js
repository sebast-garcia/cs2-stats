// dynamodb.js - Replaces firestore.js for AWS DynamoDB
const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const {
  DynamoDBDocumentClient,
  PutCommand,
  UpdateCommand,
  GetCommand,
} = require("@aws-sdk/lib-dynamodb");
const http = require("http");

const dynamoClient = new DynamoDBClient({ region: "sa-east-1" });
const docClient = DynamoDBDocumentClient.from(dynamoClient);

const TABLE_MATCHES = "cs2-matches";
const TABLE_PLAYERS = "cs2-players";
const TABLE_CONFIG = "cs2-config";

// Get public IP from EC2 metadata
const getPublicIp = () => {
  return new Promise((resolve, reject) => {
    http.get("http://169.254.169.254/latest/meta-data/public-ipv4", (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => resolve(data.trim()));
    }).on("error", () => resolve("unknown"));
  });
};

const initServer = async () => {
  try {
    const ip = await getPublicIp();
    console.log(`[DynamoDB] Server init - IP: ${ip}`);

    // Update server status in config
    await docClient.send(
      new UpdateCommand({
        TableName: TABLE_CONFIG,
        Key: { configKey: "server-status" },
        UpdateExpression: "SET #state = :state, publicIp = :ip, lastAction = :time",
        ExpressionAttributeNames: { "#state": "state" },
        ExpressionAttributeValues: {
          ":state": "ON",
          ":ip": ip,
          ":time": new Date().toISOString(),
        },
      })
    );

    console.log("[DynamoDB] Server status updated to ON");
  } catch (err) {
    console.error("[DynamoDB] Error in initServer:", err.message);
  }
};

const setUserOnline = async (userId, value) => {
  try {
    await docClient.send(
      new UpdateCommand({
        TableName: TABLE_PLAYERS,
        Key: { steamId: userId },
        UpdateExpression: "SET #online = :online",
        ExpressionAttributeNames: { "#online": "online" },
        ExpressionAttributeValues: { ":online": value },
      })
    );
  } catch (err) {
    console.error("[DynamoDB] Error setUserOnline:", err.message);
  }
};

const sendMatch = async (matchData) => {
  try {
    // Store the full match
    await docClient.send(
      new PutCommand({
        TableName: TABLE_MATCHES,
        Item: {
          matchId: matchData.id,
          date: matchData.date.toISOString(),
          map: matchData.map,
          duration: matchData.duration,
          score: matchData.score,
          users: matchData.users,
          kills: matchData.kills,
          deaths: matchData.deaths,
          damages: matchData.damages,
          chats: matchData.chats,
        },
      })
    );

    console.log(`[DynamoDB] Match saved: ${matchData.id}`);

    // Update player stats
    for (const user of matchData.users) {
      if (!user.id || user.id === "BOT") continue;

      await docClient.send(
        new UpdateCommand({
          TableName: TABLE_PLAYERS,
          Key: { steamId: user.id },
          UpdateExpression: `SET #name = :name, 
            totalKills = if_not_exists(totalKills, :zero) + :kills,
            totalDeaths = if_not_exists(totalDeaths, :zero) + :deaths,
            totalAssists = if_not_exists(totalAssists, :zero) + :assists,
            totalMatches = if_not_exists(totalMatches, :zero) + :one,
            elo = if_not_exists(elo, :baseElo) + :eloChange`,
          ExpressionAttributeNames: { "#name": "name" },
          ExpressionAttributeValues: {
            ":name": user.name,
            ":kills": user.kills || 0,
            ":deaths": user.deaths || 0,
            ":assists": user.assists || 0,
            ":zero": 0,
            ":one": 1,
            ":baseElo": 1000,
            ":eloChange": calculateEloChange(user, matchData),
          },
        })
      );
    }

    console.log(`[DynamoDB] Player stats updated for ${matchData.users.length} players`);
  } catch (err) {
    console.error("[DynamoDB] Error sendMatch:", err.message);
  }
};

// Simple ELO calculation based on score and K/D
const calculateEloChange = (user, matchData) => {
  const kd = user.deaths > 0 ? user.kills / user.deaths : user.kills;
  const scorePerRound = user.rounds > 0 ? user.score / user.rounds : 0;

  // Base ELO change: +/- depending on performance
  let change = Math.round((kd - 1) * 5 + scorePerRound * 2);

  // Cap the change
  change = Math.max(-15, Math.min(15, change));

  return change;
};

const getCurrentConfig = async () => {
  try {
    const result = await docClient.send(
      new GetCommand({
        TableName: TABLE_CONFIG,
        Key: { configKey: "game-settings" },
      })
    );
    return result.Item || {};
  } catch (err) {
    console.error("[DynamoDB] Error getCurrentConfig:", err.message);
    return {};
  }
};

module.exports = {
  sendMatch,
  initServer,
  setUserOnline,
  getCurrentConfig,
};
