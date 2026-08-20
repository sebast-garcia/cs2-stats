// CS2 Log Parser - File watcher mode
// Uses fs.watchFile (stat-based, 1s interval) which works reliably across all Linux setups
// CPU impact: one stat() call per second = negligible
const fs = require("fs");
const path = require("path");
const dynamodb = require("./dynamodb");
const parser = require("./parseline");
const session = require("./session");

const LOG_DIR = "/home/cs2/cs2-server/game/csgo/logs";

dynamodb.initServer();

// Track file read positions
const filePositions = {};
let currentLogFile = null;
let currentWatcher = null;

// Process new bytes from a log file
const processNewLines = (filePath) => {
  const pos = filePositions[filePath] || 0;

  let stats;
  try {
    stats = fs.statSync(filePath);
  } catch (e) {
    return;
  }

  if (stats.size <= pos) return;

  const fd = fs.openSync(filePath, "r");
  const buffer = Buffer.alloc(stats.size - pos);
  fs.readSync(fd, buffer, 0, buffer.length, pos);
  fs.closeSync(fd);

  filePositions[filePath] = stats.size;

  const text = buffer.toString("utf8");
  const lines = text.split("\n");

  if (!text.endsWith("\n")) {
    const incomplete = lines.pop();
    filePositions[filePath] -= Buffer.byteLength(incomplete);
  }

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    if (!trimmed.startsWith("L ")) continue;

    const ev = parser.parseLine(trimmed);
    if (ev !== null && session[ev.type] !== undefined) {
      session[ev.type](ev);
    }
  }
};

// Find the most recent log file
const findLatestLog = () => {
  try {
    const files = fs.readdirSync(LOG_DIR)
      .filter(f => f.endsWith(".log"))
      .sort()
      .reverse();
    return files.length > 0 ? path.join(LOG_DIR, files[0]) : null;
  } catch (e) {
    return null;
  }
};

// Start watching a specific log file
const watchLogFile = (filePath) => {
  if (currentWatcher) {
    fs.unwatchFile(currentLogFile);
  }
  currentLogFile = filePath;
  // Poll every 1 second - one stat() syscall, negligible CPU
  fs.watchFile(filePath, { interval: 1000 }, (curr, prev) => {
    if (curr.size > prev.size) {
      processNewLines(filePath);
    }
  });
  console.log(`[Parser] Watching file: ${path.basename(filePath)}`);
};

// Check for new log files periodically (every 5s)
const checkForNewLogs = () => {
  const latest = findLatestLog();
  if (latest && latest !== currentLogFile) {
    filePositions[latest] = 0;
    console.log(`[Parser] New log file detected: ${path.basename(latest)}`);
    watchLogFile(latest);
  }
};

// Main startup
const startWatching = () => {
  if (!fs.existsSync(LOG_DIR)) {
    console.log(`[Parser] Waiting for log directory: ${LOG_DIR}`);
    setTimeout(startWatching, 5000);
    return;
  }

  console.log(`[Parser] Watching log directory: ${LOG_DIR}`);

  const latest = findLatestLog();
  if (latest) {
    const stats = fs.statSync(latest);
    filePositions[latest] = stats.size;
    console.log(`[Parser] Existing log: ${path.basename(latest)} (${stats.size} bytes, starting from end)`);
    watchLogFile(latest);
  }

  // Check for new log files every 5 seconds
  setInterval(checkForNewLogs, 5000);

  // Check for pending team assignments every 5 seconds
  setInterval(checkPendingTeams, 5000);
};

// Check DynamoDB for pending team assignments and execute via RCON
const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, GetCommand, UpdateCommand } = require("@aws-sdk/lib-dynamodb");
const { Rcon } = require("rcon-client");

const ddbClient = DynamoDBDocumentClient.from(new DynamoDBClient({ region: "sa-east-1" }));

const checkPendingTeams = async () => {
  try {
    const result = await ddbClient.send(new GetCommand({
      TableName: "cs2-config", Key: { configKey: "pending-teams" }
    }));
    const item = result.Item;
    if (!item || item.executed) return;

    console.log("[Teams] Executing team assignment...");

    // Build RCON commands
    let commands = "mp_autoteambalance 0;";
    for (const player of item.ct) {
      commands += `css_movect ${player.name};`;
    }
    for (const player of item.t) {
      commands += `css_movet ${player.name};`;
    }
    commands += "mp_restartgame 3;";

    // Execute via RCON
    const rcon = new Rcon({ host: "172.31.30.2", port: 27015, password: "lages1" });
    await rcon.connect();
    const res = await rcon.send(commands);
    console.log("[Teams] RCON result:", res);
    await rcon.end();

    // Mark as executed
    await ddbClient.send(new UpdateCommand({
      TableName: "cs2-config", Key: { configKey: "pending-teams" },
      UpdateExpression: "SET executed = :true",
      ExpressionAttributeValues: { ":true": true },
    }));
    console.log("[Teams] Teams set successfully!");
  } catch (e) {
    // Silently ignore if no pending or RCON fails (server might be off)
    if (e.message && !e.message.includes("Cannot read")) {
      console.log("[Teams] Error:", e.message);
    }
  }
};

startWatching();
console.log("CS2 Log Parser started (file watcher mode, 1s poll interval)");
