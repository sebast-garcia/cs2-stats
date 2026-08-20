# CS2 Stats - Server & Web

Sistema para trackear estadísticas de partidas de Counter-Strike 2 en un servidor dedicado con amigos. Incluye web con ranking, historial de partidas, balanceador de equipos y control del servidor.

## Arquitectura

```
┌─────────────────┐        Logs (file)        ┌──────────────────────┐
│   CS2 Server    │ ─────────────────────────► │   Log Parser (EC2)   │
│   (EC2 Linux)   │ ◄──── RCON Commands ────── │   Node.js            │
└─────────────────┘                            └──────────┬───────────┘
                                                          │ AWS SDK v3
                                                          ▼
                                               ┌──────────────────────┐
                                               │     DynamoDB         │
                                               └──────────┬───────────┘
                                                          │
┌─────────────────┐        HTTPS               ┌──────────┴───────────┐
│   Browser       │ ◄────────────────────────► │  API Gateway + Lambda│
└─────────────────┘                            └──────────────────────┘
```

## Tecnologías

| Componente | Tecnología |
|---|---|
| CS2 Dedicated Server | SteamCMD, Ubuntu 22.04, EC2 t3.small |
| Log Parser | Node.js 18, AWS SDK v3, fs.watchFile |
| Base de Datos | DynamoDB (pay-per-request) |
| API + Web | API Gateway REST + Lambda Node.js 18 |
| Frontend | HTML + Tailwind CSS (servido desde Lambda) |
| Auth | SSM Parameter Store (password server-side) |
| Plugins | Metamod:Source + CounterStrikeSharp |
| Auto-shutdown | Systemd timer + RCON status check |

## Estructura del Proyecto

```
├── lambdas/
│   └── cs2-api/
│       └── index.js            # Lambda unificada (HTML + API REST)
├── log-parser/
│   ├── index.js                # File watcher - lee logs CS2 en tiempo real
│   ├── dynamodb.js             # Capa de persistencia (AWS SDK v3)
│   ├── session.js              # Lógica de sesión de juego
│   ├── parseline.js            # Parser de líneas de log
│   ├── regex.js                # Expresiones regulares (adaptadas CS2)
│   ├── helpers.js              # Funciones utilitarias
│   ├── rcon.js                 # Cliente RCON
│   ├── types.js                # JSDoc type definitions
│   ├── package.json            # Dependencias
│   └── cs2-log-parser.service  # Systemd unit file
├── infra/
│   ├── ec2-userdata.sh         # User-data para setup inicial EC2
│   ├── cs2-auto-shutdown.sh    # Auto-apagado por inactividad (30min)
│   ├── cs2-auto-shutdown.service
│   ├── cs2-auto-shutdown.timer
│   ├── server.cfg              # Config del CS2 server (template)
│   ├── counterstrikesharp.vdf  # Metamod → CSS bridge
│   └── set-gslt.sh             # Script para configurar GSLT
├── docs/
│   ├── PLAN_CS2_PROJECT.md     # Plan del proyecto
│   └── CONTEXTO_KIRO.md       # Contexto técnico completo
└── README.md
```

## Funcionalidades de la Web

### 🏆 Ranking
- Tabla de posiciones con ELO, K/D, kills, deaths, assists
- Se actualiza automáticamente al terminar cada partida
- Sistema de ELO basado en performance individual

### 📋 Partidas
- Historial completo de partidas jugadas
- Detalle por partida: scoreboard, teams, mapa, duración

### ⚖️ Balancer
- Armador de equipos equilibrados por ELO
- Drag & drop para mover jugadores entre equipos
- Auto-balance con algoritmo greedy
- Botón "Set Teams" que aplica los equipos en el server vía RCON

### 🖥️ Server Control
- Estado del servidor en tiempo real (polling 5s)
- Encender/Apagar EC2 (protegido con password)
- Botón "JUGAR" que abre CS2 directamente (`steam://connect`)
- Historial de encendido/apagado con IP y timestamp
- Auto-shutdown si no hay jugadores por 30 minutos

## Cómo funciona el Log Parser

CS2 escribe logs en `/game/csgo/logs/`. El parser usa `fs.watchFile` (stat-based, 1s poll) para detectar cambios y leer solo los bytes nuevos. Parsea eventos como:

- `kill` - Kills con arma, headshot, etc.
- `assist` - Asistencias
- `playertriggered` - Bomb planted/defused
- `teamtriggered` - Round wins con score
- `gameover` - Fin de partida con score final
- `enteredgame` / `disconnected` - Conexiones

Al detectar `gameover`, guarda la partida completa en DynamoDB y actualiza las stats de cada jugador (ELO, K/D, totales).

## Seguridad

- **Sin secretos en frontend** - Password se pide con prompt y viaja en body
- **Validación server-side** - Lambda valida contra SSM Parameter Store
- **IAM mínimo privilegio** - Lambda solo accede a tablas cs2-*, EC2 con tag específico
- **Throttling** - API Gateway con 10 rps / burst 20
- **RCON solo local** - El log parser accede vía IP privada en la misma EC2
- **Auto-shutdown** - Protección contra olvidos (30 min sin jugadores = apagado)

## Deploy

### Lambda (web + API)
```bash
cd lambdas/cs2-api
zip -r ../../cs2-api.zip index.js
aws lambda update-function-code \
  --function-name cs2-api \
  --zip-file fileb://cs2-api.zip \
  --region sa-east-1
```

### Log Parser (en la EC2)
```bash
scp -i key.pem log-parser/*.js ubuntu@<IP>:/tmp/
ssh -i key.pem ubuntu@<IP> "sudo cp /tmp/*.js /home/cs2/log-parser/ && sudo systemctl restart cs2-log-parser"
```

### CS2 Server Update (post-patch Valve)
```bash
ssh -i key.pem ubuntu@<IP>
sudo systemctl stop cs2-server
sudo -u cs2 /opt/steamcmd/steamcmd.sh +force_install_dir /home/cs2/cs2-server +login anonymous +app_update 730 +quit
# Re-agregar metamod a gameinfo.gi si se borró
sudo systemctl start cs2-server
```

## Requisitos AWS

- EC2 t3.small (100GB gp3)
- DynamoDB (3 tablas: cs2-matches, cs2-players, cs2-config)
- Lambda + API Gateway
- IAM roles (cs2-lambda-role, cs2-ec2-role)
- SSM Parameter Store
- Budget alarm ($30/mes)

## Costo Estimado

~$12/mes (si juegan ~50hs/mes). Si la EC2 queda apagada, ~$10/mes (solo disco).
