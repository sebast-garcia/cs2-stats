// rcon.js - RCON client to send commands to CS2 server (localhost)
const { Rcon } = require("rcon-client");

const SERVER_IP = "127.0.0.1";
const SERVER_PORT = 27015;
const RCON_PASSWORD = process.env.RCON_PASSWORD || "CHANGE_ME";

const runCommand = (command) => {
  return new Promise(async (resolve, reject) => {
    try {
      const rcon = new Rcon({
        host: SERVER_IP,
        port: SERVER_PORT,
        password: RCON_PASSWORD,
      });

      rcon.on("authenticated", () => {
        resolve(rcon);
      });

      rcon.on("error", (error) => {
        reject(error);
      });

      await rcon.connect();
    } catch (error) {
      reject(error);
    }
  })
    .then((rcon) => Promise.all([rcon, rcon.send(command)]))
    .then(([rcon, result]) => {
      console.log(`[RCON] Command sent: ${command.substring(0, 80)}`);
      return rcon.end();
    })
    .catch((error) => {
      console.error("[RCON] Error:", error.message || error);
      return;
    });
};

module.exports = {
  SERVER_PORT: SERVER_PORT,
  runCommand: runCommand,
};
