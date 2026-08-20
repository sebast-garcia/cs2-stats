#!/bin/bash
# CS2 Server Setup - User Data Script
set -e

# Update system
apt-get update && apt-get upgrade -y

# Install dependencies for SteamCMD and CS2
dpkg --add-architecture i386
apt-get update
apt-get install -y lib32gcc-s1 lib32stdc++6 libsdl2-2.0-0:i386 curl wget unzip tar nodejs npm

# Create cs2 user
useradd -m -s /bin/bash cs2
echo "cs2 ALL=(ALL) NOPASSWD:ALL" >> /etc/sudoers

# Install SteamCMD
mkdir -p /opt/steamcmd
cd /opt/steamcmd
curl -sqL "https://steamcdn-a.akamaihd.net/client/installer/steamcmd_linux.tar.gz" | tar zxvf -
chown -R cs2:cs2 /opt/steamcmd

# Install CS2 Dedicated Server
su - cs2 -c '/opt/steamcmd/steamcmd.sh +force_install_dir /home/cs2/cs2-server +login anonymous +app_update 730 validate +quit'

# Create server.cfg
mkdir -p /home/cs2/cs2-server/game/csgo/cfg
cat > /home/cs2/cs2-server/game/csgo/cfg/server.cfg << 'EOF'
hostname "Partidas con los pibes - CS2"
rcon_password "lages1"
sv_cheats 0
sv_lan 0
log on
sv_logfile 1
sv_log_onefile 0
mp_autoteambalance 0
mp_limitteams 0
mp_maxrounds 24
mp_halftime 1
mp_freezetime 7
mp_roundtime 1.92
mp_warmuptime 30
mp_autokick 0
sv_logflush 1
logaddress_add "127.0.0.1:3001"
EOF

chown -R cs2:cs2 /home/cs2/cs2-server

# Create systemd service for CS2
cat > /etc/systemd/system/cs2-server.service << 'EOF'
[Unit]
Description=CS2 Dedicated Server
After=network.target

[Service]
Type=simple
User=cs2
WorkingDirectory=/home/cs2/cs2-server
ExecStart=/home/cs2/cs2-server/game/bin/linuxsteamrt64/cs2 -dedicated -console -usercon +game_type 0 +game_mode 1 +mapgroup mg_active +map de_dust2 -port 27015
Restart=on-failure
RestartSec=10

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable cs2-server

# Install Node.js 18 for log parser
curl -fsSL https://deb.nodesource.com/setup_18.x | bash -
apt-get install -y nodejs

echo "CS2 Server setup complete!" > /home/cs2/setup-complete.txt
