# CS2 Stats - Documentación Técnica Completa

> Este documento sirve como contexto para futuras sesiones de desarrollo.
> Última actualización: 2026-08-19

---

## Cuenta AWS

- **Account ID:** 533354335252
- **Región:** sa-east-1 (São Paulo)
- **Profile CLI:** `csgo`
- **Credenciales:** ver `aws.txt`
- **Budget:** $30 USD/mes con alertas al 50%, 80%, 100%

---

## Arquitectura

```
Browser → API Gateway (f4kt2i6tbf) → Lambda (cs2-api) → DynamoDB
                                                       → EC2 (start/stop)
                                                       → SSM (password)

EC2 (cs2-server):
  ├── CS2 Dedicated Server (systemd: cs2-server.service)
  └── Log Parser Node.js (systemd: cs2-log-parser.service)
        └── UDP:3001 ← CS2 logs
        └── → DynamoDB (matches, players, config)
        └── → RCON localhost:27015
```

---

## Recursos AWS - ARNs y IDs

### EC2
| Campo | Valor |
|---|---|
| Instance ID | `i-00609a9f33bf7472e` |
| Tipo | t3.small (2 vCPU, 2GB RAM) |
| AMI | ami-0a8d820d3a2ad655a (Ubuntu 22.04) |
| Key Pair | `cs2-server-key` (archivo: `cs2-server-key.pem`) |
| Security Group | `sg-0a4fe9cda6056cc10` (cs2-server-sg) |
| VPC | `vpc-0678cc1f767780d9a` (default) |
| Subnet | `subnet-01936aff9a29e1056` (sa-east-1b) |
| Volume | `vol-02571509d8c8e8cf4` (100GB gp3) |
| Instance Profile | `cs2-ec2-profile` |
| IP pública | Dinámica (cambia cada start) |

### Lambda
| Campo | Valor |
|---|---|
| Nombre | `cs2-api` |
| ARN | `arn:aws:lambda:sa-east-1:533354335252:function:cs2-api` |
| Runtime | Node.js 18.x |
| Memoria | 256 MB |
| Timeout | 15s |
| Handler | `index.handler` |
| Código fuente | `C:\AgentesQ\csgo\lambdas\cs2-api\index.js` |
| Rol | `cs2-lambda-role` |

### API Gateway
| Campo | Valor |
|---|---|
| API ID | `f4kt2i6tbf` |
| Nombre | `cs2-api` |
| Tipo | REST, Regional |
| Stage | `prod` |
| URL | `https://f4kt2i6tbf.execute-api.sa-east-1.amazonaws.com/prod` |
| Throttle | 10 rps / burst 20 |

### DynamoDB
| Tabla | PK | GSI | ARN |
|---|---|---|---|
| cs2-matches | matchId (S) | date-index | `arn:aws:dynamodb:sa-east-1:533354335252:table/cs2-matches` |
| cs2-players | steamId (S) | - | `arn:aws:dynamodb:sa-east-1:533354335252:table/cs2-players` |
| cs2-config | configKey (S) | - | `arn:aws:dynamodb:sa-east-1:533354335252:table/cs2-config` |

### IAM
| Rol | ARN | Uso |
|---|---|---|
| cs2-lambda-role | `arn:aws:iam::533354335252:role/cs2-lambda-role` | Lambda: DynamoDB, EC2, SSM, CloudWatch |
| cs2-ec2-role | `arn:aws:iam::533354335252:role/cs2-ec2-role` | EC2: DynamoDB |

### SSM Parameter Store
| Parameter | Tipo | Uso |
|---|---|---|
| `/cs2/server-password` | SecureString | Auth para start/stop server desde la web |

### Security Group (sg-0a4fe9cda6056cc10)
| Proto | Puerto | Descripción |
|---|---|---|
| TCP | 22 | SSH |
| TCP | 27015 | CS2 game + RCON |
| UDP | 27015 | CS2 game |
| UDP | 27020 | CS2 SRCDS |

---

## Versiones Instaladas en EC2

| Componente | Versión |
|---|---|
| OS | Ubuntu 22.04.5 LTS |
| Node.js | v18.20.8 |
| npm | 10.8.2 |
| SteamCMD | 1785799152 |
| CS2 Server | App 730 (latest, ~71GB) |
| Metamod:Source | 2.0.0-dev+1410 (git1410, Jul 2026) |
| CounterStrikeSharp | v1.0.372 |

---

## Estructura de Archivos en EC2

```
/home/cs2/
├── cs2-server/                    # CS2 Dedicated Server
│   ├── game/
│   │   ├── cs2.sh                 # Script de arranque
│   │   ├── bin/linuxsteamrt64/cs2 # Binario
│   │   ├── csgo/
│   │   │   ├── cfg/server.cfg     # Configuración del server
│   │   │   ├── gameinfo.gi        # Tiene línea de Metamod agregada
│   │   │   ├── addons/
│   │   │   │   ├── metamod/       # Metamod:Source v2.0.0-dev+1410
│   │   │   │   │   └── counterstrikesharp.vdf  # VDF que carga CSS
│   │   │   │   ├── metamod.vdf
│   │   │   │   ├── metamod_x64.vdf
│   │   │   │   └── counterstrikesharp/  # CounterStrikeSharp v1.0.372
│   │   │   │       ├── bin/linuxsteamrt64/counterstrikesharp.so
│   │   │   │       ├── dotnet/          # .NET runtime
│   │   │   │       └── plugins/         # Plugins CSS van acá
│   │   │   ├── csgo_imported/
│   │   │   ├── csgo_core/
│   │   │   └── ...
│   │   └── ...
│   └── steamapps/
├── log-parser/                    # Log Parser (Node.js)
│   ├── index.js                   # Entry point - UDP listener
│   ├── dynamodb.js                # DB layer (AWS SDK v3)
│   ├── session.js                 # Game session logic
│   ├── parseline.js               # Line parser
│   ├── regex.js                   # Regex definitions (adaptado CS2)
│   ├── helpers.js                 # Utility functions
│   ├── rcon.js                    # RCON client (usa IP privada 172.31.30.2)
│   ├── types.js                   # JSDoc types
│   ├── package.json               # Dependencies
│   └── node_modules/
├── set-gslt.sh                    # Script para configurar GSLT
├── .steam/sdk64/                  # Symlink steamclient.so
└── Steam/                         # SteamCMD data

/opt/steamcmd/                     # SteamCMD installation
/etc/systemd/system/
├── cs2-server.service             # CS2 server systemd unit
└── cs2-log-parser.service         # Log parser systemd unit
```

---

## Estructura de Archivos Local (Windows)

```
C:\AgentesQ\csgo\
├── PLAN_CS2_PROJECT.md            # Plan general del proyecto
├── pendiente.md                   # Tareas pendientes
├── cs2-server-key.pem             # SSH key para la EC2
├── aws.txt                        # Credenciales AWS
├── ec2-userdata.sh                # User-data original (referencia)
├── set-gslt.sh                    # Script GSLT (copia)
├── simulate_match.py              # Script para simular partidas (testing)
├── lambdas/
│   └── cs2-api/
│       ├── index.js               # Lambda code (HTML + API)
│       └── package.json
├── log-parser/                    # Log parser source (copia local)
│   ├── index.js
│   ├── dynamodb.js
│   ├── session.js
│   ├── parseline.js
│   ├── regex.js
│   ├── helpers.js
│   ├── rcon.js
│   ├── types.js
│   ├── package.json
│   └── cs2-log-parser.service
└── web/                           # Proyecto original (referencia CS:GO)
    └── csgo-stats-master/
```

---

## Proceso de Deploy

### Lambda (web + API)
```bash
# Desde C:\AgentesQ\csgo\
powershell -Command "Compress-Archive -Path 'lambdas\cs2-api\index.js' -DestinationPath 'lambdas\cs2-api.zip' -Force"
aws lambda update-function-code --function-name cs2-api --zip-file fileb://lambdas\cs2-api.zip --profile csgo --region sa-east-1
```

### Log Parser (en la EC2)
```bash
# Subir archivos modificados:
scp -i cs2-server-key.pem <archivo> ubuntu@<IP>:/tmp/
# En la EC2:
sudo cp /tmp/<archivo> /home/cs2/log-parser/
sudo chown cs2:cs2 /home/cs2/log-parser/<archivo>
sudo systemctl restart cs2-log-parser
```

### CS2 Server update (después de patch de Valve)
```bash
ssh -i cs2-server-key.pem ubuntu@<IP>
sudo systemctl stop cs2-server
sudo -u cs2 /opt/steamcmd/steamcmd.sh +force_install_dir /home/cs2/cs2-server +login anonymous +app_update 730 +quit
sudo systemctl start cs2-server
```

---

## Endpoints de la Web/API

### Páginas HTML (GET)
| Ruta | Descripción |
|---|---|
| `/prod` | Ranking de jugadores |
| `/prod/matches` | Historial de partidas |
| `/prod/balancer` | Armador de equipos (drag & drop) |
| `/prod/server` | Panel control server (start/stop/connect) |

### API JSON (GET)
| Ruta | Respuesta |
|---|---|
| `/prod/api/ranking` | Array de jugadores con ELO, K/D, stats |
| `/prod/api/matches` | Array de partidas (resumen) |
| `/prod/api/matches/{id}` | Detalle completo de una partida |
| `/prod/api/players` | Array de jugadores con stats totales |
| `/prod/api/server/status` | Estado EC2 + IP + config |

### API Protegida (POST, requiere password en body)
| Ruta | Body | Acción |
|---|---|---|
| `/prod/api/server/start` | `{"password":"..."}` | Enciende EC2 |
| `/prod/api/server/stop` | `{"password":"..."}` | Apaga EC2 |

---

## Configuración CS2 Server

### server.cfg
```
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
sv_hibernate_when_empty 1
```

### Launch line (systemd)
```
/home/cs2/cs2-server/game/cs2.sh -dedicated -port 27015 +game_alias competitive +map de_dust2 +sv_setsteamaccount 201A5E02C0E2F3F217B0FD5AB457F595 +exec server.cfg
```

### GSLT
- **Token:** `201A5E02C0E2F3F217B0FD5AB457F595`
- **Generado en:** https://steamcommunity.com/dev/managegameservers

---

## Seguridad

| Aspecto | Implementación |
|---|---|
| Secretos en frontend | Ninguno. Password se pide con prompt() y viaja en body |
| Auth start/stop | Password validado server-side contra SSM Parameter Store |
| IAM Lambda | Mínimo privilegio: solo tablas cs2-*, EC2 con tag, SSM param específico |
| IAM EC2 | Solo DynamoDB write en tablas cs2-* |
| API Gateway | Throttle 10 rps, sin API keys expuestas |
| SSH | Solo via key pair, puerto 22 abierto |
| RCON | Solo localhost (log parser en misma EC2) |

---

## Flujo de Datos

```
1. Jugador se conecta al CS2 server
2. CS2 genera logs → UDP localhost:3001
3. Log parser recibe → parsea eventos (kill, assist, bomb, round, gameover)
4. Al finalizar partida → dynamodb.sendMatch() guarda en cs2-matches
5. También actualiza cs2-players (ELO, kills, deaths, etc.)
6. Web hace fetch a /api/ranking, /api/matches → Lambda lee DynamoDB → responde JSON
7. Browser renderiza los datos
```

---

## Regex adaptado para CS2

El cambio principal respecto a CS:GO fue en `gameover`:
```javascript
// CS:GO (tenía mapgroup): Game Over: competitive mg_active de_dust2 score 16:14 after 30 min
// CS2 (sin mapgroup):     Game Over: competitive de_dust2 score 11:10 after 20 min
rgx.gameover = /...Game Over: [a-z_]+ (\w+) score (\d+):(\d+) after (\d+) min$/
```

El resto de regex se mantiene idéntico (CS2 usa el mismo formato de server logs).

---

## Comandos de Referencia

```bash
# SSH
ssh -i C:\AgentesQ\csgo\cs2-server-key.pem ubuntu@<IP>

# Ver logs CS2
sudo journalctl -u cs2-server -f

# Ver logs parser
sudo journalctl -u cs2-log-parser -f

# Restart services
sudo systemctl restart cs2-server
sudo systemctl restart cs2-log-parser

# Status
sudo systemctl status cs2-server
sudo systemctl status cs2-log-parser

# IP pública actual
curl http://169.254.169.254/latest/meta-data/public-ipv4

# Simular partida (testing)
python3 /tmp/simulate_match.py

# AWS CLI (desde Windows)
aws ec2 describe-instances --instance-ids i-00609a9f33bf7472e --profile csgo --region sa-east-1
aws ec2 start-instances --instance-ids i-00609a9f33bf7472e --profile csgo --region sa-east-1
aws ec2 stop-instances --instance-ids i-00609a9f33bf7472e --profile csgo --region sa-east-1
```

---

## Costos Mensuales (~$10-12/mes)

| Servicio | Costo |
|---|---|
| EC2 t3.small (50hs/mes) | ~$1.30 |
| EBS 100GB gp3 | ~$9.60 |
| DynamoDB on-demand | ~$0.10 |
| Lambda + API Gateway | ~$0.10 |
| Egress (~5GB) | ~$0.75 |
| **Total** | **~$12/mes** |

---

## Notas Importantes

- **RCON:** El CS2 server escucha en la IP privada de la EC2 (`172.31.30.2`), NO en `127.0.0.1`. El log-parser rcon.js debe usar la IP privada o actualizarse para detectarla dinámicamente.
- **IP pública:** Cambia cada vez que se enciende. El log parser la detecta y la guarda en DynamoDB automáticamente.
- **gameinfo.gi:** Tiene una línea agregada manualmente para cargar Metamod (`Game csgo/addons/metamod`). Si se updatean los archivos del juego, esta línea puede desaparecer y hay que re-agregarla.
- **Metamod VDF path:** El archivo `addons/metamod/counterstrikesharp.vdf` usa path `addons/counterstrikesharp/bin/linuxsteamrt64/counterstrikesharp` (relativo a `game/csgo/`).

---

## Pendiente para Próxima Sesión

1. **Plugin CSS para mover equipos desde la web** — Escribir un plugin C# para CounterStrikeSharp que exponga un comando RCON tipo `css_moveteam "jugador" ct/t`. Luego conectar el Balancer de la web para que al hacer "Set Teams" envíe esos comandos via RCON.

2. **Arreglar rcon.js del log parser** — Cambiar de `127.0.0.1` a la IP privada de la EC2 o a `0.0.0.0` para que funcione el RCON desde el parser.

3. **Test real con partida** — Conectarse al server con amigos y verificar el flujo completo (logs → parser → DynamoDB → web).

4. **Opcional:** Plugins adicionales CSS (knife round, !map command, admin commands).
