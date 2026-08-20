// CS2 Stats - Unified Lambda (HTML + API)
// Serves HTML pages and handles API requests from a single Lambda
const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const {
  DynamoDBDocumentClient,
  ScanCommand,
  GetCommand,
  UpdateCommand,
} = require("@aws-sdk/lib-dynamodb");
const {
  EC2Client,
  StartInstancesCommand,
  StopInstancesCommand,
  DescribeInstancesCommand,
} = require("@aws-sdk/client-ec2");
const {
  SSMClient,
  GetParameterCommand,
} = require("@aws-sdk/client-ssm");

const dynamoClient = new DynamoDBClient({ region: "sa-east-1" });
const docClient = DynamoDBDocumentClient.from(dynamoClient);
const ec2Client = new EC2Client({ region: "sa-east-1" });
const ssmClient = new SSMClient({ region: "sa-east-1" });

const INSTANCE_ID = "i-00609a9f33bf7472e";

// Cache SSM password for 5 minutes to reduce calls
let cachedPassword = null;
let passwordCacheTime = 0;
const PASSWORD_CACHE_TTL = 300000; // 5 min

async function getServerPassword() {
  const now = Date.now();
  if (cachedPassword && now - passwordCacheTime < PASSWORD_CACHE_TTL) {
    return cachedPassword;
  }
  const result = await ssmClient.send(
    new GetParameterCommand({ Name: "/cs2/server-password", WithDecryption: true })
  );
  cachedPassword = result.Parameter.Value;
  passwordCacheTime = now;
  return cachedPassword;
}

// --- API Handlers ---
const getMatches = async () => {
  const result = await docClient.send(new ScanCommand({ TableName: "cs2-matches" }));
  return (result.Items || [])
    .map((m) => ({
      matchId: m.matchId, map: m.map, date: m.date,
      score: m.score, duration: m.duration,
      playerCount: (m.users || []).length,
    }))
    .sort((a, b) => new Date(b.date) - new Date(a.date));
};

const getMatch = async (matchId) => {
  const result = await docClient.send(
    new GetCommand({ TableName: "cs2-matches", Key: { matchId } })
  );
  return result.Item || null;
};

const getPlayers = async () => {
  const result = await docClient.send(new ScanCommand({ TableName: "cs2-players" }));
  return (result.Items || []).sort((a, b) => (b.elo || 0) - (a.elo || 0));
};

const getRanking = async () => {
  const players = await getPlayers();
  return players.map((p, idx) => ({
    rank: idx + 1, steamId: p.steamId, name: p.name,
    elo: p.elo || 0, kills: p.totalKills || 0,
    deaths: p.totalDeaths || 0, assists: p.totalAssists || 0,
    matches: p.totalMatches || 0,
    kd: p.totalDeaths > 0 ? ((p.totalKills || 0) / p.totalDeaths).toFixed(2) : "0.00",
  }));
};

const getServerStatus = async () => {
  const result = await ec2Client.send(
    new DescribeInstancesCommand({ InstanceIds: [INSTANCE_ID] })
  );
  const instance = result.Reservations?.[0]?.Instances?.[0];
  if (!instance) return { state: "NOT_FOUND" };
  const config = await docClient.send(
    new GetCommand({ TableName: "cs2-config", Key: { configKey: "server-status" } })
  );
  return {
    state: instance.State.Name.toUpperCase(),
    publicIp: instance.PublicIpAddress || null,
    instanceType: instance.InstanceType,
    launchTime: instance.LaunchTime,
    config: config.Item || {},
  };
};

const startServer = async () => {
  await ec2Client.send(new StartInstancesCommand({ InstanceIds: [INSTANCE_ID] }));
  const now = new Date().toISOString();
  await docClient.send(new UpdateCommand({
    TableName: "cs2-config", Key: { configKey: "server-status" },
    UpdateExpression: "SET #state = :state, lastAction = :time",
    ExpressionAttributeNames: { "#state": "state" },
    ExpressionAttributeValues: { ":state": "STARTING", ":time": now },
  }));
  await docClient.send(new UpdateCommand({
    TableName: "cs2-config", Key: { configKey: "server-log" },
    UpdateExpression: "SET #entries = list_append(if_not_exists(#entries, :empty), :entry)",
    ExpressionAttributeNames: { "#entries": "entries" },
    ExpressionAttributeValues: { ":empty": [], ":entry": [{ action: "START", time: now, ip: "pending..." }] },
  }));
  return { message: "Server starting...", state: "STARTING" };
};

const stopServer = async () => {
  // Get current IP before stopping
  const desc = await ec2Client.send(new DescribeInstancesCommand({ InstanceIds: [INSTANCE_ID] }));
  const currentIp = desc.Reservations?.[0]?.Instances?.[0]?.PublicIpAddress || "unknown";
  await ec2Client.send(new StopInstancesCommand({ InstanceIds: [INSTANCE_ID] }));
  const now = new Date().toISOString();
  await docClient.send(new UpdateCommand({
    TableName: "cs2-config", Key: { configKey: "server-status" },
    UpdateExpression: "SET #state = :state, lastAction = :time",
    ExpressionAttributeNames: { "#state": "state" },
    ExpressionAttributeValues: { ":state": "STOPPING", ":time": now },
  }));
  await docClient.send(new UpdateCommand({
    TableName: "cs2-config", Key: { configKey: "server-log" },
    UpdateExpression: "SET #entries = list_append(if_not_exists(#entries, :empty), :entry)",
    ExpressionAttributeNames: { "#entries": "entries" },
    ExpressionAttributeValues: { ":empty": [], ":entry": [{ action: "STOP", time: now, ip: currentIp }] },
  }));
  return { message: "Server stopping...", state: "STOPPING" };
};

// --- Response helpers ---
const jsonResponse = (statusCode, body) => ({
  statusCode,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

const htmlResponse = (html) => ({
  statusCode: 200,
  headers: { "Content-Type": "text/html; charset=utf-8" },
  body: html,
});

// --- HTML Pages ---
const layout = (title, navActive, content) => `<!DOCTYPE html>
<html lang="es" class="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>CS2 Stats - ${title}</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <script>
    tailwind.config = {
      darkMode: 'class',
      theme: { extend: { colors: {
        cs2: { dark: '#0a0e17', darker: '#060911', card: '#111827', border: '#1f2937', accent: '#f97316', gold: '#fbbf24', ct: '#5b9bd5', t: '#d4a843' }
      }}}
    }
  </script>
  <style>
    body { background: linear-gradient(180deg, #060911 0%, #0a0e17 100%); min-height: 100vh; }
    .glow-orange { text-shadow: 0 0 20px rgba(249, 115, 22, 0.3); }
    .dragging { opacity: 0.5; transform: scale(0.95); }
    .drag-over { border-color: #f97316 !important; background: rgba(249, 115, 22, 0.05); }
  </style>
</head>
<body class="text-gray-100 font-sans">
  <nav class="bg-cs2-darker/80 backdrop-blur-sm border-b border-cs2-border sticky top-0 z-50">
    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
      <div class="flex items-center justify-between h-16">
        <div class="flex items-center gap-2">
          <span class="text-2xl">🎯</span>
          <span class="text-xl font-bold text-cs2-accent glow-orange">CS2 Stats</span>
        </div>
        <div class="flex gap-1 sm:gap-4">
          ${['ranking','matches','balancer','server'].map(p => {
            const label = p.charAt(0).toUpperCase() + p.slice(1);
            const href = p === 'ranking' ? '/prod' : '/prod/' + p;
            const active = navActive === p ? 'bg-cs2-accent/20 text-cs2-accent' : 'text-gray-300 hover:text-white hover:bg-gray-700/50';
            return '<a href="' + href + '" class="px-3 py-2 rounded-md text-sm font-medium ' + active + ' transition">' + label + '</a>';
          }).join('')}
        </div>
      </div>
    </div>
  </nav>
  <script>
    const API_BASE = '/' + window.location.pathname.split('/')[1];
    const api = {
      async get(path) { const r = await fetch(API_BASE + '/api' + path); if (!r.ok) throw new Error(r.status); return r.json(); },
      async post(path, body={}) { const r = await fetch(API_BASE + '/api' + path, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body) }); if (!r.ok) { const e = await r.json().catch(()=>({})); throw new Error(e.error || r.status); } return r.json(); }
    };
    const utils = {
      formatDate(d) { if(!d) return '-'; return new Date(d).toLocaleDateString('es-AR',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}); },
      formatDuration(s) { if(!s) return '-'; const m=Math.floor(s/60); return m+':'+(Math.round(s%60)+'').padStart(2,'0'); },
      getStateBadge(state) { const colors={RUNNING:'text-green-400',STOPPED:'text-red-400',STARTING:'text-yellow-400',STOPPING:'text-orange-400'}; const c=colors[state]||'text-gray-400'; return '<span class="inline-flex items-center gap-1 '+c+' font-semibold"><span class="w-2 h-2 rounded-full bg-current animate-pulse"></span>'+( state||'UNKNOWN')+'</span>'; }
    };
  </script>
  <main class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
    ${content}
  </main>
</body>
</html>`;

const PAGE_RANKING = layout('Ranking', 'ranking', `
  <div class="mb-8">
    <h1 class="text-3xl font-bold text-white">Ranking</h1>
    <p class="text-gray-400 mt-1">Clasificación general de jugadores</p>
  </div>
  <div class="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
    <div class="bg-cs2-card border border-cs2-border rounded-lg p-4"><p class="text-gray-400 text-sm">Total Partidas</p><p class="text-2xl font-bold text-white" id="total-matches">-</p></div>
    <div class="bg-cs2-card border border-cs2-border rounded-lg p-4"><p class="text-gray-400 text-sm">Jugadores</p><p class="text-2xl font-bold text-white" id="total-players">-</p></div>
    <div class="bg-cs2-card border border-cs2-border rounded-lg p-4"><p class="text-gray-400 text-sm">Mejor K/D</p><p class="text-2xl font-bold text-cs2-accent" id="best-kd">-</p></div>
  </div>
  <div class="bg-cs2-card border border-cs2-border rounded-lg overflow-hidden">
    <div class="overflow-x-auto">
      <table class="w-full text-sm">
        <thead><tr class="bg-gray-800/50 text-gray-400 text-left">
          <th class="px-4 py-3">#</th><th class="px-4 py-3">Jugador</th><th class="px-4 py-3 text-center">ELO</th><th class="px-4 py-3 text-center">Partidas</th><th class="px-4 py-3 text-center">Kills</th><th class="px-4 py-3 text-center">Deaths</th><th class="px-4 py-3 text-center">Assists</th><th class="px-4 py-3 text-center">K/D</th>
        </tr></thead>
        <tbody id="ranking-body"><tr><td colspan="8" class="px-4 py-8 text-center text-gray-500">Cargando...</td></tr></tbody>
      </table>
    </div>
  </div>
  <script>
    (async()=>{
      try {
        const [ranking, matches] = await Promise.all([api.get('/ranking'), api.get('/matches')]);
        document.getElementById('total-matches').textContent = matches.length;
        document.getElementById('total-players').textContent = ranking.length;
        if(ranking.length) { const b=ranking.reduce((a,p)=>parseFloat(p.kd)>parseFloat(a.kd)?p:a,ranking[0]); document.getElementById('best-kd').textContent=b.name+' ('+b.kd+')'; }
        const tbody=document.getElementById('ranking-body');
        if(!ranking.length){ tbody.innerHTML='<tr><td colspan="8" class="px-4 py-8 text-center text-gray-500">No hay datos. ¡A jugar!</td></tr>'; return; }
        tbody.innerHTML=ranking.map((p,i)=>'<tr class="border-t border-cs2-border hover:bg-gray-800/30'+(i<3?' bg-cs2-accent/5':'')+'"><td class="px-4 py-3">'+(i===0?'🥇':i===1?'🥈':i===2?'🥉':'<span class=text-gray-500>'+p.rank+'</span>')+'</td><td class="px-4 py-3 font-medium text-white">'+p.name+'</td><td class="px-4 py-3 text-center font-bold text-cs2-gold">'+p.elo+'</td><td class="px-4 py-3 text-center text-gray-300">'+p.matches+'</td><td class="px-4 py-3 text-center text-green-400">'+p.kills+'</td><td class="px-4 py-3 text-center text-red-400">'+p.deaths+'</td><td class="px-4 py-3 text-center text-blue-400">'+p.assists+'</td><td class="px-4 py-3 text-center font-mono '+(parseFloat(p.kd)>=1?'text-green-400':'text-red-400')+'">'+p.kd+'</td></tr>').join('');
      } catch(e){ document.getElementById('ranking-body').innerHTML='<tr><td colspan="8" class="px-4 py-8 text-center text-red-400">Error al cargar</td></tr>'; }
    })();
  </script>
`);

const PAGE_MATCHES = layout('Partidas', 'matches', `
  <div class="mb-8"><h1 class="text-3xl font-bold text-white">Partidas</h1><p class="text-gray-400 mt-1">Historial de partidas jugadas</p></div>
  <div class="space-y-4" id="matches-list"><div class="text-center text-gray-500 py-8">Cargando...</div></div>
  <div id="match-modal" class="fixed inset-0 bg-black/70 backdrop-blur-sm hidden z-50 overflow-y-auto">
    <div class="min-h-screen flex items-start justify-center p-4 pt-16">
      <div class="bg-cs2-card border border-cs2-border rounded-lg w-full max-w-4xl p-6">
        <div class="flex justify-between items-center mb-6"><h2 class="text-xl font-bold text-white" id="modal-title">Detalle</h2><button onclick="closeModal()" class="text-gray-400 hover:text-white text-2xl">&times;</button></div>
        <div id="modal-content">Cargando...</div>
      </div>
    </div>
  </div>
  <script>
    (async()=>{
      try{
        const matches=await api.get('/matches');
        const c=document.getElementById('matches-list');
        if(!matches.length){c.innerHTML='<div class="text-center text-gray-500 py-8">No hay partidas.</div>';return;}
        c.innerHTML=matches.map(m=>'<div class="bg-cs2-card border border-cs2-border rounded-lg p-4 hover:border-cs2-accent/50 transition cursor-pointer" onclick="showMatch(\\''+m.matchId+'\\')"><div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2"><div class="flex items-center gap-4"><div class="text-center min-w-[60px]"><p class="text-lg font-bold text-white">'+(m.map||'-')+'</p><p class="text-xs text-gray-500">mapa</p></div><div class="text-center min-w-[80px]"><p class="text-lg font-bold"><span class="text-cs2-ct">'+(m.score?.ct||0)+'</span><span class="text-gray-500 mx-1">-</span><span class="text-cs2-t">'+(m.score?.t||0)+'</span></p></div></div><div class="flex items-center gap-4 text-sm text-gray-400"><span>👥 '+(m.playerCount||0)+'</span><span>⏱️ '+utils.formatDuration(m.duration)+'</span><span>📅 '+utils.formatDate(m.date)+'</span></div></div></div>').join('');
      }catch(e){document.getElementById('matches-list').innerHTML='<div class="text-center text-red-400 py-8">Error</div>';}
    })();
    async function showMatch(id){
      document.getElementById('match-modal').classList.remove('hidden');
      const c=document.getElementById('modal-content'); c.innerHTML='Cargando...';
      try{
        const m=await api.get('/matches/'+id);
        document.getElementById('modal-title').textContent=m.map+' - '+utils.formatDate(m.date);
        const users=(m.users||[]).sort((a,b)=>(b.score||0)-(a.score||0));
        c.innerHTML='<div class="grid grid-cols-2 gap-4 mb-6"><div class="text-center p-3 bg-cs2-ct/10 border border-cs2-ct/30 rounded-lg"><p class="text-cs2-ct font-bold text-2xl">'+(m.score?.ct||0)+'</p><p class="text-xs text-gray-400">CT</p></div><div class="text-center p-3 bg-cs2-t/10 border border-cs2-t/30 rounded-lg"><p class="text-cs2-t font-bold text-2xl">'+(m.score?.t||0)+'</p><p class="text-xs text-gray-400">T</p></div></div><table class="w-full text-sm"><thead><tr class="bg-gray-800/50 text-gray-400"><th class="px-3 py-2 text-left">Jugador</th><th class="px-3 py-2">Team</th><th class="px-3 py-2">K</th><th class="px-3 py-2">D</th><th class="px-3 py-2">A</th><th class="px-3 py-2">Score</th></tr></thead><tbody>'+users.map(u=>'<tr class="border-t border-cs2-border"><td class="px-3 py-2 text-white">'+(u.name||u.id)+'</td><td class="px-3 py-2 text-center '+(u.team==="CT"?"text-cs2-ct":"text-cs2-t")+'">'+(u.team||'-')+'</td><td class="px-3 py-2 text-center text-green-400">'+(u.kills||0)+'</td><td class="px-3 py-2 text-center text-red-400">'+(u.deaths||0)+'</td><td class="px-3 py-2 text-center text-blue-400">'+(u.assists||0)+'</td><td class="px-3 py-2 text-center font-bold">'+(u.score||0)+'</td></tr>').join('')+'</tbody></table>';
      }catch(e){c.innerHTML='<div class="text-red-400">Error</div>';}
    }
    function closeModal(){document.getElementById('match-modal').classList.add('hidden');}
    document.addEventListener('keydown',e=>{if(e.key==='Escape')closeModal();});
  </script>
`);

const PAGE_BALANCER = layout('Balancer', 'balancer', `
  <div class="mb-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
    <div><h1 class="text-3xl font-bold text-white">Team Balancer</h1><p class="text-gray-400 mt-1">Armá equipos equilibrados por ELO</p></div>
    <div class="flex gap-2">
      <button onclick="autoBalance()" class="px-4 py-2 bg-cs2-accent hover:bg-cs2-accent/80 text-white font-medium rounded-lg transition">⚡ Auto-Balance</button>
      <button onclick="setTeams()" class="px-4 py-2 bg-green-600 hover:bg-green-700 text-white font-medium rounded-lg transition">🎮 Set Teams</button>
    </div>
  </div>
  <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
    <div class="bg-cs2-card border border-cs2-border rounded-lg p-4">
      <h2 class="text-lg font-bold text-white mb-3">👥 Disponibles <span class="text-xs text-gray-500" id="av-count">(0)</span></h2>
      <div id="pool" class="space-y-2 min-h-[200px] border-2 border-dashed border-cs2-border rounded-lg p-3" ondragover="ev(event)" ondrop="drop(event,'pool')"></div>
    </div>
    <div class="bg-cs2-card border border-cs2-ct/30 rounded-lg p-4">
      <h2 class="text-lg font-bold text-cs2-ct mb-1">🛡️ CT</h2>
      <p class="text-sm text-gray-400 mb-3">ELO: <span id="ct-elo" class="font-bold text-cs2-ct">0</span></p>
      <div id="ct" class="space-y-2 min-h-[200px] border-2 border-dashed border-cs2-ct/30 rounded-lg p-3" ondragover="ev(event)" ondrop="drop(event,'ct')"></div>
    </div>
    <div class="bg-cs2-card border border-cs2-t/30 rounded-lg p-4">
      <h2 class="text-lg font-bold text-cs2-t mb-1">💣 T</h2>
      <p class="text-sm text-gray-400 mb-3">ELO: <span id="t-elo" class="font-bold text-cs2-t">0</span></p>
      <div id="t" class="space-y-2 min-h-[200px] border-2 border-dashed border-cs2-t/30 rounded-lg p-3" ondragover="ev(event)" ondrop="drop(event,'t')"></div>
    </div>
  </div>
  <div class="mt-6 text-center"><p class="text-gray-400">Diferencia ELO: <span id="elo-diff" class="font-bold text-white">0</span></p></div>
  <script>
    let teams={pool:[],ct:[],t:[]};
    (async()=>{ try{ teams.pool=await api.get('/players'); render(); }catch(e){document.getElementById('pool').innerHTML='<p class="text-red-400 text-sm">Error</p>';} })();
    function card(p){return '<div class="flex items-center justify-between bg-gray-800/50 border border-cs2-border rounded px-3 py-2 cursor-move hover:border-gray-600" draggable="true" ondragstart="ds(event,\\''+p.steamId+'\\')" data-id="'+p.steamId+'"><span class="text-sm font-medium text-white">'+p.name+'</span><span class="text-xs font-mono text-cs2-gold">'+(p.elo||0)+'</span></div>';}
    function render(){
      ['pool','ct','t'].forEach(t=>{document.getElementById(t).innerHTML=teams[t].map(card).join('')||'';});
      document.getElementById('av-count').textContent='('+teams.pool.length+')';
      const ce=teams.ct.reduce((s,p)=>s+(p.elo||0),0), te=teams.t.reduce((s,p)=>s+(p.elo||0),0);
      document.getElementById('ct-elo').textContent=ce; document.getElementById('t-elo').textContent=te;
      document.getElementById('elo-diff').textContent=Math.abs(ce-te);
    }
    function ds(e,id){e.dataTransfer.setData('text',id);}
    function ev(e){e.preventDefault();}
    function drop(e,target){
      e.preventDefault(); const id=e.dataTransfer.getData('text'); let player;
      for(const t of['pool','ct','t']){const i=teams[t].findIndex(p=>p.steamId===id);if(i!==-1){player=teams[t].splice(i,1)[0];break;}}
      if(player){teams[target].push(player);render();}
    }
    function autoBalance(){
      const all=[...teams.pool,...teams.ct,...teams.t].sort((a,b)=>(b.elo||0)-(a.elo||0));
      teams={pool:[],ct:[],t:[]};
      for(const p of all){const ce=teams.ct.reduce((s,x)=>s+(x.elo||0),0),te=teams.t.reduce((s,x)=>s+(x.elo||0),0);(ce<=te?teams.ct:teams.t).push(p);}
      render();
    }
    async function setTeams(){
      if(!teams.ct.length&&!teams.t.length){alert('Armá los equipos primero');return;}
      const pw=prompt('Password del server:');if(!pw)return;
      try{
        const r=await api.post('/server/teams',{password:pw,ct:teams.ct.map(p=>({name:p.name})),t:teams.t.map(p=>({name:p.name}))});
        alert('✅ '+r.message);
      }catch(e){alert('❌ Error: '+e.message);}
    }
  </script>
`);

const PAGE_SERVER = layout('Server', 'server', `
  <div class="mb-8"><h1 class="text-3xl font-bold text-white">Server Control</h1><p class="text-gray-400 mt-1">Panel de control del servidor CS2</p></div>
  <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
    <div class="bg-cs2-card border border-cs2-border rounded-lg p-6">
      <h2 class="text-lg font-bold text-white mb-4">Estado</h2>
      <div class="space-y-4">
        <div class="flex justify-between"><span class="text-gray-400">Estado</span><span id="srv-state">-</span></div>
        <div class="flex justify-between"><span class="text-gray-400">IP Pública</span><span id="srv-ip" class="font-mono text-white">-</span></div>
        <div class="flex justify-between"><span class="text-gray-400">Tipo</span><span id="srv-type" class="text-white">-</span></div>
      </div>
      <div class="mt-6 p-3 bg-gray-900/50 rounded-lg hidden" id="connect-box">
        <p class="text-xs text-gray-400 mb-2">Conectar:</p>
        <code class="text-sm text-green-400 font-mono" id="connect-str">-</code>
        <button onclick="navigator.clipboard.writeText(document.getElementById('connect-str').textContent)" class="ml-2 text-xs text-cs2-accent hover:underline">Copiar</button>
        <a id="steam-link" href="#" class="mt-3 block w-full px-4 py-3 bg-gradient-to-r from-blue-600 to-blue-800 hover:from-blue-500 hover:to-blue-700 text-white font-bold rounded-lg transition text-center text-lg">🎮 JUGAR</a>
      </div>
    </div>
    <div class="bg-cs2-card border border-cs2-border rounded-lg p-6">
      <h2 class="text-lg font-bold text-white mb-4">Acciones</h2>
      <div class="space-y-3">
        <button id="btn-start" onclick="serverAction('start')" disabled class="w-full px-4 py-3 bg-green-600 hover:bg-green-700 disabled:bg-gray-700 disabled:text-gray-500 text-white font-medium rounded-lg transition">▶️ Encender</button>
        <button id="btn-stop" onclick="serverAction('stop')" disabled class="w-full px-4 py-3 bg-red-600 hover:bg-red-700 disabled:bg-gray-700 disabled:text-gray-500 text-white font-medium rounded-lg transition">⏹️ Apagar</button>
      </div>
      <div class="mt-4 p-3 bg-yellow-900/20 border border-yellow-600/30 rounded-lg">
        <p class="text-yellow-400 text-sm">⚠️ Apagá el server cuando terminen para no gastar guita.</p>
      </div>
      <div class="mt-4"><p class="text-xs text-gray-500 mb-2">Log:</p><div id="log" class="bg-gray-900/50 rounded p-2 max-h-32 overflow-y-auto text-xs font-mono text-gray-400 space-y-1"></div></div>
    </div>
  </div>
  <div class="mt-6 bg-cs2-card border border-cs2-border rounded-lg p-6">
    <h2 class="text-lg font-bold text-white mb-4">📅 Historial de Encendido/Apagado</h2>
    <div id="server-history" class="space-y-2 text-sm max-h-48 overflow-y-auto">
      <p class="text-gray-500">Cargando...</p>
    </div>
  </div>
  <div class="mt-6 bg-cs2-card border border-cs2-border rounded-lg p-6">
    <h2 class="text-lg font-bold text-white mb-4">Info</h2>
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
      <div><p class="text-gray-400">Hostname</p><p class="text-white">Partidas con los pibes</p></div>
      <div><p class="text-gray-400">Puerto</p><p class="text-white">27015</p></div>
      <div><p class="text-gray-400">Mapa default</p><p class="text-white">de_dust2</p></div>
      <div><p class="text-gray-400">Región</p><p class="text-white">São Paulo</p></div>
    </div>
  </div>
  <script>
    function log(m){const l=document.getElementById('log');l.innerHTML+='<p>['+new Date().toLocaleTimeString('es-AR')+'] '+m+'</p>';l.scrollTop=l.scrollHeight;}
    async function loadStatus(){
      try{
        const s=await api.get('/server/status'); const state=s.state?.toUpperCase()||'UNKNOWN';
        document.getElementById('srv-state').innerHTML=utils.getStateBadge(state);
        document.getElementById('srv-ip').textContent=s.publicIp||'Sin IP (apagado)';
        document.getElementById('srv-type').textContent=s.instanceType||'-';
        const cb=document.getElementById('connect-box');
        if(s.publicIp&&state==='RUNNING'){cb.classList.remove('hidden');document.getElementById('connect-str').textContent='connect '+s.publicIp+':27015';document.getElementById('steam-link').href='steam://connect/'+s.publicIp+':27015';}else{cb.classList.add('hidden');}
        document.getElementById('btn-start').disabled=(state!=='STOPPED');
        document.getElementById('btn-stop').disabled=(state!=='RUNNING');
      }catch(e){document.getElementById('srv-state').innerHTML=utils.getStateBadge('ERROR');}
    }
    async function serverAction(action){
      const pw=prompt('Password del server:'); if(!pw)return;
      try{
        document.getElementById('btn-'+action).disabled=true;
        log('Enviando '+action.toUpperCase()+'...');
        const r=await api.post('/server/'+action,{password:pw});
        log('✅ '+r.message); loadStatus();
      }catch(e){log('❌ '+e.message);}
    }
    async function loadHistory(){
      try{
        const entries=await api.get('/server/log');
        const el=document.getElementById('server-history');
        if(!entries.length){el.innerHTML='<p class="text-gray-500">Sin actividad registrada</p>';return;}
        el.innerHTML=entries.map(e=>'<div class="flex items-center gap-3 py-1 border-b border-cs2-border/50"><span class="'+(e.action==='START'?'text-green-400':'text-red-400')+' font-mono text-xs w-16">'+(e.action==='START'?'▶ ON':'⏹ OFF')+'</span><span class="text-gray-300 text-xs">'+utils.formatDate(e.time)+'</span>'+(e.ip?'<span class="text-gray-500 text-xs font-mono">'+e.ip+'</span>':'')+'</div>').join('');
      }catch(e){document.getElementById('server-history').innerHTML='<p class="text-gray-500">-</p>';}
    }
    loadStatus(); loadHistory(); setInterval(loadStatus,5000);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)loadStatus();});
  </script>
`);

// --- Main Handler ---
exports.handler = async (event) => {
  const method = event.httpMethod;
  const path = event.path;

  // --- HTML Pages ---
  if (method === "GET") {
    if (path === "/" || path === "/ranking") return htmlResponse(PAGE_RANKING);
    if (path === "/matches") return htmlResponse(PAGE_MATCHES);
    if (path === "/balancer") return htmlResponse(PAGE_BALANCER);
    if (path === "/server") return htmlResponse(PAGE_SERVER);
  }

  // --- API Endpoints (prefixed with /api) ---
  try {
    if (method === "GET" && path === "/api/matches") return jsonResponse(200, await getMatches());
    if (method === "GET" && path.startsWith("/api/matches/")) {
      const id = path.split("/api/matches/")[1]?.slice(0, 200).replace(/[<>]/g, "");
      if (!id) return jsonResponse(400, { error: "Missing matchId" });
      const m = await getMatch(id);
      return m ? jsonResponse(200, m) : jsonResponse(404, { error: "Not found" });
    }
    if (method === "GET" && path === "/api/players") return jsonResponse(200, await getPlayers());
    if (method === "GET" && path === "/api/ranking") return jsonResponse(200, await getRanking());
    if (method === "GET" && path === "/api/server/status") return jsonResponse(200, await getServerStatus());
    if (method === "GET" && path === "/api/server/log") {
      const result = await docClient.send(new GetCommand({ TableName: "cs2-config", Key: { configKey: "server-log" } }));
      const entries = (result.Item?.entries || []).slice(-20).reverse();
      return jsonResponse(200, entries);
    }

    // Protected endpoints - require password
    if (method === "POST" && (path === "/api/server/start" || path === "/api/server/stop")) {
      const body = JSON.parse(event.body || "{}");
      const password = body.password;
      if (!password) return jsonResponse(401, { error: "Password requerido" });

      const expected = await getServerPassword();
      if (password !== expected) return jsonResponse(403, { error: "Password incorrecto" });

      if (path === "/api/server/start") return jsonResponse(200, await startServer());
      if (path === "/api/server/stop") return jsonResponse(200, await stopServer());
    }

    // Set Teams - writes pending command for log parser to execute via RCON
    if (method === "POST" && path === "/api/server/teams") {
      const body = JSON.parse(event.body || "{}");
      if (!body.password) return jsonResponse(401, { error: "Password requerido" });
      const expected = await getServerPassword();
      if (body.password !== expected) return jsonResponse(403, { error: "Password incorrecto" });

      if (!body.ct || !body.t) return jsonResponse(400, { error: "Missing ct/t arrays" });

      await docClient.send(new PutCommand({
        TableName: "cs2-config",
        Item: {
          configKey: "pending-teams",
          ct: body.ct,
          t: body.t,
          timestamp: new Date().toISOString(),
          executed: false,
        },
      }));
      return jsonResponse(200, { message: "Teams queued. Server will apply in ~5 seconds." });
    }

    return jsonResponse(404, { error: "Not found" });
  } catch (err) {
    console.error("Error:", err);
    return jsonResponse(500, { error: "Internal server error" });
  }
};
