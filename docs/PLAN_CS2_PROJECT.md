# Plan de Proyecto: CS2 Server + Web Stats

## Objetivo
Revivir el proyecto de stats de CS:GO adaptándolo a Counter-Strike 2, reemplazando Firebase por servicios AWS y modernizando la web.

---

## Arquitectura Final

```
┌─────────────────┐         UDP Logs          ┌──────────────────────┐
│   CS2 Server    │ ─────────────────────────► │   Log Parser (EC2)   │
│   (EC2 Linux)   │ ◄──── RCON Commands ────── │   Node.js + UDP      │
└─────────────────┘                            └──────────┬───────────┘
                                                          │
                                                          │ AWS SDK v3
                                                          ▼
                                               ┌──────────────────────┐
                                               │     DynamoDB         │
                                               │  (matches, players,  │
                                               │   config)            │
                                               └──────────┬───────────┘
                                                          │
                                                          │
┌─────────────────┐        HTTPS               ┌──────────┴───────────┐
│   Browser       │ ◄────────────────────────► │  API Gateway + Lambda│
│   (usuarios)    │                            │  (HTML + API unif.)  │
└─────────────────┘                            └──────────────────────┘
                                                          │
                                                          ▼
                                               ┌──────────────────────┐
                                               │  SSM Parameter Store │
                                               │  (password server)   │
                                               └──────────────────────┘
```

**Sin S3 público.** Todo el HTML se sirve desde la Lambda.
**Sin API Keys expuestas.** Los endpoints de control requieren password validado server-side contra SSM.

---

## Stack Tecnológico

| Componente | Tecnología | Notas |
|---|---|---|
| CS2 Dedicated Server | SteamCMD en EC2 Linux | Ubuntu 22.04, t3.small, 80GB gp3 |
| Log Parser | Node.js 18 en la misma EC2 | Escucha UDP:3001, parsea logs CS2, escribe en DynamoDB |
| Base de Datos | DynamoDB | Serverless, pay-per-request |
| API + Web | API Gateway REST + Lambda (Node.js 18) | Una Lambda sirve HTML y API |
| Auth server control | SSM Parameter Store | Password validado server-side |
| Web Frontend | HTML + Tailwind CDN (inline en Lambda) | Tema oscuro CS2, responsive |
| Control EC2 | Misma Lambda | Start/Stop con password |

---

## Recursos AWS Creados

### Budget
- **Nombre:** `cs2-monthly-30usd`
- **Límite:** $30 USD/mes
- **Alertas:** 50%, 80%, 100% → cuentacsgogp@gmail.com

### EC2
- **Instance ID:** `i-00609a9f33bf7472e`
- **Tipo:** t3.small (2 vCPU, 2GB RAM)
- **AMI:** Ubuntu 22.04 (ami-0a8d820d3a2ad655a)
- **Disco:** 80GB gp3
- **Security Group:** sg-0a4fe9cda6056cc10 (cs2-server-sg)
- **Key Pair:** cs2-server-key (clave en `cs2-server-key.pem`)
- **AZ:** sa-east-1b
- **Instance Profile:** cs2-ec2-profile (rol cs2-ec2-role con DynamoDB access)
- **IP Pública:** Cambia cada vez que se enciende (no tiene Elastic IP)

### IAM
- **Rol Lambda:** `cs2-lambda-role` — DynamoDB CRUD, EC2 start/stop (tag=cs2-server), SSM, CloudWatch
- **Rol EC2:** `cs2-ec2-role` — DynamoDB CRUD (para el log parser)

### Lambda
- **Función:** `cs2-api` (arn:aws:lambda:sa-east-1:533354335252:function:cs2-api)
- **Runtime:** Node.js 18, 256MB, timeout 15s
- **Sirve:** HTML de la web + API JSON + validación de password

### API Gateway
- **API ID:** `f4kt2i6tbf`
- **URL:** https://f4kt2i6tbf.execute-api.sa-east-1.amazonaws.com/prod
- **Stage:** prod
- **Throttle:** 10 rps / burst 20

### DynamoDB (todas PAY_PER_REQUEST)
| Tabla | PK | GSI |
|---|---|---|
| cs2-matches | matchId (S) | date-index (date S) |
| cs2-players | steamId (S) | - |
| cs2-config | configKey (S) | - |

### SSM Parameter Store
- **Parameter:** `/cs2/server-password` (SecureString)
- **Uso:** Valida password para start/stop del server

### Security Group (sg-0a4fe9cda6056cc10)
| Protocolo | Puerto | Descripción |
|---|---|---|
| TCP | 22 | SSH |
| TCP | 27015 | CS2 game + RCON |
| UDP | 27015 | CS2 game |
| UDP | 27020 | CS2 SRCDS |

---

## URLs

- **Web + API:** https://f4kt2i6tbf.execute-api.sa-east-1.amazonaws.com/prod
- **Páginas:** `/prod` (ranking), `/prod/matches`, `/prod/balancer`, `/prod/server`
- **API JSON:** `/prod/api/matches`, `/prod/api/players`, `/prod/api/ranking`, `/prod/api/server/status`
- **API protegida:** `POST /prod/api/server/start`, `POST /prod/api/server/stop` (requiere password en body)

---

## Servicios en la EC2

| Servicio | Descripción | Estado |
|---|---|---|
| `cs2-server.service` | CS2 Dedicated Server | Enabled (se inicia con la EC2) |
| `cs2-log-parser.service` | Log Parser UDP → DynamoDB | Enabled, running |

---

## Configuración del CS2 Server

**server.cfg** (`/home/cs2/cs2-server/game/csgo/cfg/server.cfg`):
- hostname: "Partidas con los pibes - CS2"
- rcon_password: "lages1"
- Competitive: 24 rounds, 7s freeze, 1.92 roundtime
- Logs UDP a localhost:3001
- sv_hibernate_when_empty 1 (ahorra CPU cuando no hay nadie)

**Launch command:**
```
./game/cs2.sh -dedicated -port 27015 +game_alias competitive +map de_dust2 +exec server.cfg
```

---

## Costos Mensuales Estimados (SIN free tier)

| Servicio | Costo |
|---|---|
| EC2 t3.small (50hs/mes) | ~$1.30 |
| EBS 80GB gp3 (fijo) | ~$7.68 |
| DynamoDB on-demand | ~$0.10 |
| Lambda + API Gateway | ~$0.10 |
| Egress (juego ~5GB) | ~$0.75 |
| **TOTAL** | **~$10/mes** |

> Si la EC2 queda apagada todo el mes: ~$8/mes (solo disco + serverless)

---

## Estado del Proyecto

### ✅ Completado
- [x] Infra AWS (EC2, SG, DynamoDB, IAM, Budget, SSM)
- [x] Lambda + API Gateway con auth server-side
- [x] Web HTML + Tailwind (ranking, partidas, balancer, server control)
- [x] Log parser adaptado a CS2 + DynamoDB
- [x] Log parser desplegado y funcionando como servicio
- [x] Test end-to-end: simulación de partida → DynamoDB → Web ✓
- [x] CS2 dedicated server descargado via SteamCMD (~71GB)
- [x] server.cfg + systemd service configurados

### ⏳ Pendiente
- [ ] Verificar que CS2 arranca correctamente (`systemctl start cs2-server`)
- [ ] Configurar GSLT (Game Server Login Token) — necesita cuenta Steam
- [ ] Test real: conectarse al server, jugar una partida, ver stats en la web
- [ ] Apagar la EC2 hasta la próxima sesión de juego

### 🔜 Mejoras futuras (opcional)
- [ ] Dominio custom (ej: cs2stats.algo.com) → API Gateway custom domain
- [ ] Más mapas en rotación (mapgroup)
- [ ] Instalar CounterStrikeSharp (plugins: retakes, 1v1, arenas)
- [ ] Gráficos de progreso de ELO en la web (chart.js)
- [ ] Página de detalle por jugador (historial personal)
- [ ] Notificaciones (Discord webhook cuando alguien prende el server)
- [ ] Auto-apagado si no hay jugadores conectados por 30min

---

## Comandos Útiles

### SSH al server
```bash
ssh -i cs2-server-key.pem ubuntu@<IP_PUBLICA>
```

### Configurar GSLT (una vez que tengas el token)
```bash
sudo bash /home/cs2/set-gslt.sh TU_TOKEN_AQUI
```

### Arrancar/parar CS2 manualmente
```bash
sudo systemctl start cs2-server
sudo systemctl stop cs2-server
sudo systemctl status cs2-server
```

### Ver logs del CS2 server
```bash
sudo journalctl -u cs2-server -f
```

### Ver logs del log parser
```bash
sudo journalctl -u cs2-log-parser -f
```

### Actualizar CS2 server (después de un update de Valve)
```bash
sudo -u cs2 /opt/steamcmd/steamcmd.sh +force_install_dir /home/cs2/cs2-server +login anonymous +app_update 730 validate +quit
```

### Conectarse al server desde CS2
```
connect <IP_PUBLICA>:27015
```
