#!/bin/bash
# Uso: sudo bash /home/cs2/set-gslt.sh TU_TOKEN_AQUI
if [ -z "$1" ]; then
  echo "Uso: $0 GSLT_TOKEN"
  exit 1
fi
sudo sed -i "s|+exec server.cfg|+sv_setsteamaccount $1 +exec server.cfg|" /etc/systemd/system/cs2-server.service
sudo systemctl daemon-reload
echo "GSLT configurado: $1"
echo "Reinicia el server con: sudo systemctl restart cs2-server"
