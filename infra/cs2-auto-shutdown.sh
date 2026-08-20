#!/bin/bash
# Auto-shutdown CS2 server if no humans connected for 30 minutes
# Runs every 5 minutes via systemd timer
# Counter file tracks consecutive checks with 0 humans

COUNTER_FILE="/tmp/cs2_idle_counter"
RCON_HOST="172.31.30.2"
RCON_PORT="27015"
MAX_IDLE=6  # 6 checks * 5 min = 30 min

# Check if CS2 server is running
if ! systemctl is-active --quiet cs2-server; then
    echo "CS2 server not running, skipping check"
    rm -f "$COUNTER_FILE"
    exit 0
fi

# Get player count via RCON using node
HUMANS=$(cd /home/cs2/log-parser && node -e "
const {Rcon}=require('rcon-client');
(async()=>{
  try{
    const r=new Rcon({host:'$RCON_HOST',port:$RCON_PORT,password:'lages1'});
    await r.connect();
    const s=await r.send('status');
    const m=s.match(/(\d+) humans/);
    console.log(m?m[1]:'0');
    await r.end();
  }catch(e){console.log('-1');}
})();
" 2>/dev/null)

echo "$(date): Humans connected: $HUMANS"

# If RCON failed, skip this check
if [ "$HUMANS" = "-1" ]; then
    echo "RCON failed, skipping"
    exit 0
fi

# If humans are connected, reset counter
if [ "$HUMANS" != "0" ]; then
    echo "Players online, resetting idle counter"
    rm -f "$COUNTER_FILE"
    exit 0
fi

# No humans - increment counter
CURRENT=$(cat "$COUNTER_FILE" 2>/dev/null || echo "0")
CURRENT=$((CURRENT + 1))
echo "$CURRENT" > "$COUNTER_FILE"
echo "No humans. Idle count: $CURRENT/$MAX_IDLE"

# If idle for too long, shutdown
if [ "$CURRENT" -ge "$MAX_IDLE" ]; then
    echo "IDLE FOR 30 MINUTES - SHUTTING DOWN EC2"
    rm -f "$COUNTER_FILE"
    # Log the auto-shutdown
    logger "CS2 auto-shutdown: no players for 30 minutes"
    sudo shutdown now
fi
