(() => {
  const canvas = document.getElementById('c');
  const ctx = canvas.getContext('2d');
  const phaseEl = document.getElementById('phase');
  const timeEl  = document.getElementById('time');
  const p1El    = document.getElementById('p1');
  const p2El    = document.getElementById('p2');

  // --- World size (~3x area vs original 22x14=308 -> 33x28=924)
  const COLS=33, ROWS=28;
  const TILE = Math.floor(Math.min(canvas.width / COLS, canvas.height / ROWS));
  const MARGIN_X = (canvas.width - COLS*TILE)/2;
  const MARGIN_Y = (canvas.height - ROWS*TILE)/2;

  // --- Gameplay timing & tunables (put all time-related knobs up front)
  // Phase durations (seconds)
  const PHASE_DUR = { BUILD:20, CANNONS:8, COMBAT:10, RESOLVE:3 };
  // Combat timings
  let CANNON_RELOAD = 4.0;     // seconds per cannon reload
  let PLAYER_FIRE_COOLDOWN = 0.3; // seconds between manual shots per player
  // Projectile timings
  const BULLET_SPEED = 10;       // tiles per second
  const BULLET_LIFE  = 3;      // seconds
  const BULLET_RADIUS = 0.4;    // visual radius in tiles (not time, but nearby)
  // Per-round limits
  const CANNONS_PER_ROUND = 2;
  // Visual style toggles
  let WALL_STYLE = 'rock'; // default wall style if per-player not set
  // Optional per-player wall styles (set to null to inherit global)
  let WALL_STYLE_P1 = null; // e.g., 'rock' | 'log' | 'banana_hedge' | 'fence' | null for inherit
  let WALL_STYLE_P2 = null;
  let LAND_STYLE_LEFT = 'antique';  // 'antique' | 'tropical' | 'swamp'
  let LAND_STYLE_RIGHT = 'antique'; // 'antique' | 'tropical' | 'swamp'
  const SHOW_RELOAD_ARC = true;
  // Impact feedback (cannonball vs wall)
  // Suggestion: magnitude 0.5–2.5, duration 0.05–0.25 sec
  let SHAKE_WALL_HIT_MAG = 1.8;
  let SHAKE_WALL_HIT_DUR = 0.14;
  // Animation clock for subtle visuals
  let animTime = 0;
  // Ambient birds
  const birds = []; // {x,y,vx,vy,amp,phase,scale,tint,flap,flapSpeed}
  let birdSpawnTimer = 0;
  // Castle visuals (per-player)
  let CASTLE_STYLE_P1 = 'hut'; // 'hut' | 'castle' | 'temple'
  let CASTLE_STYLE_P2 = 'hut';

  // Tetromino-like pieces (I, O, T, L, J, S, Z) defined as relative coords
  const PIECES = [
    // I
    [{x:0,y:0},{x:1,y:0},{x:2,y:0},{x:3,y:0}],
    // O
    [{x:0,y:0},{x:1,y:0},{x:0,y:1},{x:1,y:1}],
    // T
    [{x:0,y:0},{x:1,y:0},{x:2,y:0},{x:1,y:1}],
    // L
    [{x:0,y:0},{x:1,y:0},{x:2,y:0},{x:0,y:1}],
    // J
    [{x:0,y:0},{x:1,y:0},{x:2,y:0},{x:2,y:1}],
    // S
    [{x:1,y:0},{x:2,y:0},{x:0,y:1},{x:1,y:1}],
    // Z
    [{x:0,y:0},{x:1,y:0},{x:1,y:1},{x:2,y:1}],
  ];

  // Players
  const P1 = { x:3, y:3, r:0, score:0, color:'#7ee787', piece:0, hasCastle:false, castle:null, bag:[] };
  const P2 = { x:COLS-4, y:ROWS-4, r:0, score:0, color:'#89b4fa', piece:0, hasCastle:false, castle:null, bag:[] };
  const RING_RADIUS = 2; // Chebyshev radius for auto-ring walls around castle

  // Terrain: 0 land; 1 water (river)
  const terrain = Array.from({length:ROWS},()=>Array(COLS).fill(0));
  // Generate a meandering vertical river to split two tropical islands
  function generateRiver(){
    const mid = Math.floor(COLS/2);
    const amplitude = Math.max(2, Math.floor(COLS*0.05));
    const baseWidth = 3; // half-width around center
    let phase = Math.random()*Math.PI*2;
    const phaseStep = (Math.PI*2)/ROWS * 0.7;
    for (let y=0; y<ROWS; y++){
      const offset = Math.round(Math.sin(phase) * amplitude);
      const cx = mid + offset;
      const w = baseWidth + (Math.random()<0.25 ? 1 : 0);
      for (let x=Math.max(0, cx-w); x<=Math.min(COLS-1, cx+w); x++){
        terrain[y][x]=1; // water
      }
      phase += phaseStep;
    }
  }
  generateRiver();

  // Grid: 0 empty; 1 P1 fence; 2 P2 fence
  const grid = Array.from({length:ROWS},()=>Array(COLS).fill(0));

  // Ensure starting tiles are valid land on the correct halves
  function findNearestLand(x,y,half){
    const mid = Math.floor(COLS/2);
    const minX = half===1 ? 0 : mid;
    const maxX = half===1 ? mid-1 : COLS-1;
    if (terrain[y] && terrain[y][x]===0) return {x,y};
    const maxR = Math.max(COLS, ROWS);
    for (let r=1; r<maxR; r++){
      for (let dy=-r; dy<=r; dy++){
        for (let dx=-r; dx<=r; dx++){
          const nx=x+dx, ny=y+dy;
          if (ny<0||ny>=ROWS||nx<minX||nx>maxX) continue;
          if (terrain[ny][nx]===0) return {x:nx,y:ny};
        }
      }
    }
    return {x,y};
  }
  Object.assign(P1, findNearestLand(P1.x,P1.y,1));
  Object.assign(P2, findNearestLand(P2.x,P2.y,2));

  // --- Huts (neutral targets/resources)
  const HUTS = []; // array of {x,y,side}
  const HUTS_PER_SIDE = 4;

  function nearWater(x,y,rad=1){
    for (let dy=-rad; dy<=rad; dy++){
      for (let dx=-rad; dx<=rad; dx++){
        const nx=x+dx, ny=y+dy;
        if (ny<0||ny>=ROWS||nx<0||nx>=COLS) continue;
        if (terrain[ny][nx]===1) return true;
      }
    }
    return false;
  }

  function farFromOthers(x,y,minDist=3){
    for (const h of HUTS){
      if (Math.abs(h.x-x)+Math.abs(h.y-y) < minDist) return false; // Manhattan spacing
    }
    return true;
  }

  function generateHuts(){
    const mid = Math.floor(COLS/2);
    // Left island (side 1)
    let placed=0, tries=0;
    while (placed<HUTS_PER_SIDE && tries<2000){
      tries++;
      const x = Math.floor(Math.random()*mid);
      const y = Math.floor(Math.random()*ROWS);
      if (terrain[y][x]!==0) continue; // land only
      if (nearWater(x,y,2)) continue;  // keep a buffer from water
      if (!farFromOthers(x,y,4)) continue;
      HUTS.push({x,y,side:1});
      placed++;
    }
    // Right island (side 2)
    placed=0; tries=0;
    while (placed<HUTS_PER_SIDE && tries<2000){
      tries++;
      const x = mid + Math.floor(Math.random()*(COLS-mid));
      const y = Math.floor(Math.random()*ROWS);
      if (terrain[y][x]!==0) continue;
      if (nearWater(x,y,2)) continue;
      if (!farFromOthers(x,y,4)) continue;
      HUTS.push({x,y,side:2});
      placed++;
    }
  }
  generateHuts();

  // Phases
  const PHASES = { BUILD:'BUILD', CANNONS:'CANNONS', COMBAT:'COMBAT', RESOLVE:'RESOLVE', GAMEOVER:'GAMEOVER' };
  let phase = PHASES.BUILD;
  let phaseTime = PHASE_DUR.BUILD;
  let winner = null; // 1 or 2 when game ends
  const wins = {1:0, 2:0, draws:0};
  let gameOverScored = false;
  // Game control flags
  let GAME_RUNNING = false;
  let GAME_PAUSED = false;

  function clearArray2D(arr, val=0){ for (let y=0;y<arr.length;y++){ arr[y].fill(val); } }
  function resetMap(){
    // reset terrain to land then regenerate river and huts
    for (let y=0;y<ROWS;y++){ for (let x=0;x<COLS;x++){ terrain[y][x]=0; } }
    generateRiver();
    HUTS.length = 0; generateHuts();
  }
  function resetRound(){
    clearArray2D(grid, 0);
    cannons.length = 0; bullets.length = 0;
    territory[1] = new Set(); territory[2] = new Set();
    P1.hasCastle=false; P1.castle=null; P1.r=0; P1.score=0; Object.assign(P1, findNearestLand(3,3,1));
    P2.hasCastle=false; P2.castle=null; P2.r=0; P2.score=0; Object.assign(P2, findNearestLand(COLS-4,ROWS-4,2));
    resetBag(P1); resetBag(P2);
    cannonsPlacedThisRound={1:0,2:0}; playerFireCD={1:0,2:0};
    winner=null; gameOverScored=false;
    phase = PHASES.BUILD; phaseTime = PHASE_DUR.BUILD;
  }
  function startNewRound(regen=true){ if (regen) resetMap(); resetRound(); }
  function declareWinner(w){
    if (phase!==PHASES.GAMEOVER){ phase = PHASES.GAMEOVER; winner = w; }
    if (!gameOverScored){
      if (w===1) wins[1]++; else if (w===2) wins[2]++; else wins.draws++;
      gameOverScored = true;
    }
  }

  // Keyboard input (edge-triggered for single-step movement)
  const keysDown = new Set();      // currently held keys by e.key
  const codesDown = new Set();     // currently held keys by e.code
  let keysPressed = new Set();     // keys pressed this tick (e.key)
  let codesPressed = new Set();    // codes pressed this tick (e.code)
  addEventListener('keydown', e => {
    // prevent page scroll on arrows and numpad navigation keys we use
    const preventKeys = new Set(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight']);
    const preventCodes = new Set(['Numpad7','Numpad8','Numpad9']);
    if (preventKeys.has(e.key) || preventCodes.has(e.code)) e.preventDefault();
    if (!keysDown.has(e.key)) keysPressed.add(e.key);
    if (!codesDown.has(e.code)) codesPressed.add(e.code);
    keysDown.add(e.key);
    codesDown.add(e.code);
  });
  addEventListener('keyup',   e => { keysDown.delete(e.key); codesDown.delete(e.code); });
  function pressedKey(...k){ return k.some(x => keysPressed.has(x)); }
  function pressedCode(...c){ return c.some(x => codesPressed.has(x)); }

  function rotatePoint(p, r){
    // r = 0..3
    const maps = [
      {x:+p.x, y:+p.y},
      {x:-p.y, y:+p.x},
      {x:-p.x, y:-p.y},
      {x:+p.y, y:-p.x},
    ];
    return maps[r%4];
  }

  // Piece randomizer (7-bag)
  function shuffled(arr){ const a=arr.slice(); for (let i=a.length-1;i>0;i--){ const j=Math.floor(Math.random()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; } return a; }
  function resetBag(player){ player.bag = shuffled([...PIECES.keys()]); player.piece = player.bag.pop(); }
  function nextPiece(player){ if (player.bag.length===0) player.bag = shuffled([...PIECES.keys()]); player.piece = player.bag.pop(); }

  // --- Castle ring helpers
  function ringTiles(cx,cy,r){
    const tiles=[];
    for (let y=cy-r; y<=cy+r; y++){
      for (let x=cx-r; x<=cx+r; x++){
        if (x<0||y<0||x>=COLS||y>=ROWS) continue;
        const dx=Math.abs(x-cx), dy=Math.abs(y-cy);
        if (Math.max(dx,dy)===r) tiles.push({x,y});
      }
    }
    return tiles;
  }

  function canPlaceCastleAt(x,y,owner){
    const mid = Math.floor(COLS/2);
    if (x<0||y<0||x>=COLS||y>=ROWS) return false;
    if (terrain[y][x]!==0) return false;
    if (owner===1 && x>=mid) return false;
    if (owner===2 && x< mid) return false;
    // ring must fit and be valid
    for (const t of ringTiles(x,y,RING_RADIUS)){
      if (terrain[t.y][t.x]!==0) return false;
      if (owner===1 && t.x>=mid) return false;
      if (owner===2 && t.x< mid) return false;
      for (const h of HUTS){ if (h.x===t.x && h.y===t.y) return false; }
      if (grid[t.y][t.x]!==0) return false;
    }
    for (const h of HUTS){ if (h.x===x && h.y===y) return false; }
    if (grid[y][x]!==0) return false;
    return true;
  }

  function placeCastle(p,owner){
    const {x,y}=p;
    if (!canPlaceCastleAt(x,y,owner)) return false;
    p.hasCastle = true; p.castle = {x,y};
    for (const t of ringTiles(x,y,RING_RADIUS)){
      grid[t.y][t.x] = owner; // auto ring walls
    }
    return true;
  }

  function canPlaceAt(px,py,r,piece,owner){
    const shape = PIECES[piece].map(p => rotatePoint(p,r));
    const mid = Math.floor(COLS/2);
    for (const s of shape){
      const gx = px + s.x, gy = py + s.y;
      if (gx<0||gy<0||gx>=COLS||gy>=ROWS) return false;
      if (terrain[gy][gx]!==0) return false; // cannot build on water
      if (owner===1 && gx>=mid) return false; // left island only
      if (owner===2 && gx< mid) return false; // right island only
      // cannot build over a hut
      for (const h of HUTS){ if (h.x===gx && h.y===gy) return false; }
      if (grid[gy][gx] !== 0) return false;
    }
    return true;
  }

  function place(px,py,r,piece,owner){
    const shape = PIECES[piece].map(p => rotatePoint(p,r));
    for (const s of shape){
      const gx = px + s.x, gy = py + s.y;
      grid[gy][gx] = owner;
    }
  }

  function handleBuildInput(p, owner){
    const mid = Math.floor(COLS/2);
    let nx=p.x, ny=p.y;
    if (owner===1){
      if (pressedKey('w')) ny--;
      if (pressedKey('s')) ny++;
      if (pressedKey('a')) nx--;
      if (pressedKey('d')) nx++;
      // Actions: T=rotate left, Y=rotate right, U=place/confirm
      if (pressedKey('t','T')) p.r=(p.r+3)%4;
      if (pressedKey('y','Y')) p.r=(p.r+1)%4;
      if (pressedKey('u','U')){
  if (!p.hasCastle){ if (placeCastle(p,1)){ spawnDustParticles(p.x,p.y); addShake(2,0.08); p.score+=3; } }
  else if (canPlaceAt(p.x,p.y,p.r,p.piece,1)){ place(p.x,p.y,p.r,p.piece,1); spawnDustParticles(p.x,p.y); addShake(2,0.08); p.score+=1; nextPiece(p); }
      }
    } else {
      if (pressedKey('ArrowUp'))    ny--;
      if (pressedKey('ArrowDown'))  ny++;
      if (pressedKey('ArrowLeft'))  nx--;
      if (pressedKey('ArrowRight')) nx++;
      // Actions: Numpad7=rotate left, Numpad8=rotate right, Numpad9=place/confirm
      if (pressedCode('Numpad7') || pressedKey('7')) p.r=(p.r+3)%4;
      if (pressedCode('Numpad8') || pressedKey('8')) p.r=(p.r+1)%4;
      if (pressedCode('Numpad9') || pressedKey('9')){
  if (!p.hasCastle){ if (placeCastle(p,2)){ spawnDustParticles(p.x,p.y); addShake(2,0.08); p.score+=3; } }
  else if (canPlaceAt(p.x,p.y,p.r,p.piece,2)){ place(p.x,p.y,p.r,p.piece,2); spawnDustParticles(p.x,p.y); addShake(2,0.08); p.score+=1; nextPiece(p); }
      }
    }
    // Clamp and enforce side
    nx = Math.max(0, Math.min(COLS-1, nx));
    ny = Math.max(0, Math.min(ROWS-1, ny));
    if (owner===1 && nx>=mid) nx = mid-1;
    if (owner===2 && nx< mid) nx = mid;
    // Prevent cursor stepping onto water
    if (terrain[ny][nx]===0){ p.x=nx; p.y=ny; }
  }

  // Cannons
  const cannons = []; // {x,y,owner,cd}
  let cannonsPlacedThisRound = {1:0, 2:0};
  // manual fire rate limiter
  let playerFireCD = {1:0,2:0};

  // Bullets
  const bullets = []; // {x,y,vx,vy,owner,life}

  // --- Particles (visual-only impact debris)
  const particles = []; // {x,y,vx,vy,life,clr}
  const MAX_PARTICLES = 600;
  function spawnImpactParticles(tx, ty, owner){
    const cx = tx + 0.5, cy = ty + 0.5;
    const baseClr = owner===1 ? 'rgba(61,220,132,' : 'rgba(78,161,255,';
    const n = 12;
    for (let i=0;i<n;i++){
      const a = Math.random()*Math.PI*2;
      const s = 2 + Math.random()*5;
      const vx = Math.cos(a)*s, vy = Math.sin(a)*s - 1.5;
      const life = 0.4 + Math.random()*0.6;
      particles.push({x:cx, y:cy, vx, vy, life, clr:baseClr});
      if (particles.length>MAX_PARTICLES) particles.shift();
    }
  }
  // Dust puff (neutral brownish)
  function spawnDustParticles(tx, ty){
    const cx = tx + 0.5, cy = ty + 0.5;
    const base = 'rgba(160,130,90,';
    const n = 10;
    for (let i=0;i<n;i++){
      const a = Math.random()*Math.PI*2;
      const s = 1 + Math.random()*2.5;
      const vx = Math.cos(a)*s*0.6, vy = Math.sin(a)*s*0.6 - 0.5;
      const life = 0.35 + Math.random()*0.4;
      particles.push({x:cx, y:cy, vx, vy, life, clr:base});
      if (particles.length>MAX_PARTICLES) particles.shift();
    }
  }
  // Debris: leaves for banana hedge, splinters for logs, gravel for rocks
  function spawnDebrisParticles(tx, ty, ownerOfWall){
    const cx = tx + 0.5, cy = ty + 0.5;
    const style = getWallStyleFor(ownerOfWall);
    let base;
    if (style==='banana_hedge') base = 'rgba(60,160,80,';
    else if (style==='log') base = 'rgba(110,80,50,';
    else if (style==='rock') base = 'rgba(120,120,130,';
    else base = 'rgba(100,120,100,';
    const n = 12;
    for (let i=0;i<n;i++){
      const a = Math.random()*Math.PI*2;
      const s = 2 + Math.random()*4;
      const vx = Math.cos(a)*s, vy = Math.sin(a)*s - 1.0;
      const life = 0.4 + Math.random()*0.5;
      particles.push({x:cx, y:cy, vx, vy, life, clr:base});
      if (particles.length>MAX_PARTICLES) particles.shift();
    }
  }
  function updateParticles(dt){
    for (let i=particles.length-1;i>=0;i--){
      const p=particles[i];
      p.life -= dt; if (p.life<=0){ particles.splice(i,1); continue; }
      p.vy += 6*dt; // gravity
      p.x += p.vx*dt*0.5; p.y += p.vy*dt*0.5;
    }
  }

  // --- Screen shake
  const shake = { t:0, dur:0, mag:0 };
  function addShake(mag, dur){
    shake.t = Math.max(shake.t, dur);
    shake.dur = Math.max(shake.dur, dur);
    shake.mag = Math.max(shake.mag, mag);
  }
  function updateShake(dt){ if (shake.t>0){ shake.t -= dt; if (shake.t<=0){ shake.t=0; shake.dur=0; shake.mag=0; } } }

  // Captured territory (per side): set of "x,y" keys
  let territory = {1:new Set(), 2:new Set()};
  function keyXY(x,y){ return x+','+y; }
  function computeTerritoryFor(side){
    const mid = Math.floor(COLS/2);
    const minX = side===1 ? 0 : mid;
    const maxX = side===1 ? mid-1 : COLS-1;
    const visited = Array.from({length:ROWS},()=>Array(COLS).fill(false));
    const q=[];
    for (let y=0;y<ROWS;y++){
      const sx = side===1 ? minX : maxX;
      if (terrain[y][sx]===0 && grid[y][sx]!==side){ visited[y][sx]=true; q.push({x:sx,y}); }
    }
    const dirs=[[1,0],[-1,0],[0,1],[0,-1]];
    while (q.length){
      const {x,y}=q.shift();
      for (const [dx,dy] of dirs){
        const nx=x+dx, ny=y+dy;
        if (nx<minX||nx>maxX||ny<0||ny>=ROWS) continue;
        if (visited[ny][nx]) continue;
        if (terrain[ny][nx]!==0) continue;
        if (grid[ny][nx]===side) continue; // your walls block flood
        visited[ny][nx]=true; q.push({x:nx,y:ny});
      }
    }
    const cap = new Set();
    for (let y=0;y<ROWS;y++){
      for (let x=minX;x<=maxX;x++){
        // Only count empty land tiles inside your walls (exclude wall tiles themselves)
        if (terrain[y][x]===0 && grid[y][x]===0 && !visited[y][x]) cap.add(keyXY(x,y));
      }
    }
    return cap;
  }
  function computeTerritories(){ territory[1]=computeTerritoryFor(1); territory[2]=computeTerritoryFor(2); }

  function canPlaceCannonAt(x,y,owner){
    const p = owner===1 ? P1 : P2;
    if (!p.hasCastle) return false;
    if (x<0||y<0||x>=COLS||y>=ROWS) return false;
    if (terrain[y][x]!==0) return false;
    for (const h of HUTS){ if (h.x===x && h.y===y) return false; }
    if (grid[y][x]!==0) return false;
  // Allow only in captured/enclosed territory
  const inCap = territory[owner] && territory[owner].has(keyXY(x,y));
  if (!inCap) return false;
    for (const c of cannons){ if (c.x===x && c.y===y) return false; }
    return true;
  }

  // Resolve the wall style for a given owner (per-player override or global)
  function getWallStyleFor(owner){
    if (owner===1 && WALL_STYLE_P1) return WALL_STYLE_P1;
    if (owner===2 && WALL_STYLE_P2) return WALL_STYLE_P2;
    return WALL_STYLE;
  }

  function placeCannon(x,y,owner){
    if (!canPlaceCannonAt(x,y,owner)) return false;
    cannons.push({x,y,owner,cd:0});
    cannonsPlacedThisRound[owner]++;
    return true;
  }

  // --- Enemy system removed (no AI dots)

  function handleCannonsInput(p, owner){
    const mid = Math.floor(COLS/2);
    let nx=p.x, ny=p.y;
    if (owner===1){
      if (pressedKey('w')) ny--;
      if (pressedKey('s')) ny++;
      if (pressedKey('a')) nx--;
      if (pressedKey('d')) nx++;
      if (pressedKey('u','U')){ if (cannonsPlacedThisRound[1] < CANNONS_PER_ROUND) placeCannon(p.x,p.y,1); }
    } else {
      if (pressedKey('ArrowUp'))    ny--;
      if (pressedKey('ArrowDown'))  ny++;
      if (pressedKey('ArrowLeft'))  nx--;
      if (pressedKey('ArrowRight')) nx++;
      if (pressedCode('Numpad9') || pressedKey('9')){ if (cannonsPlacedThisRound[2] < CANNONS_PER_ROUND) placeCannon(p.x,p.y,2); }
    }
    nx = Math.max(0, Math.min(COLS-1, nx));
    ny = Math.max(0, Math.min(ROWS-1, ny));
    if (owner===1 && nx>=mid) nx = mid-1;
    if (owner===2 && nx< mid) nx = mid;
    if (terrain[ny][nx]===0){ p.x=nx; p.y=ny; }
  }

  // Combat: free-aim cursor anywhere (can cross water and sides) and fire from nearest ready cannon toward cursor on place button
  function nearestGunPos(owner, tx, ty){
    let best=null, bd=1e9;
    // prefer cannons that are reloaded
    for (const c of cannons){
      if (c.owner!==owner) continue;
      if (c.cd>0) continue;
      const d = Math.hypot((c.x+0.5)- (tx+0.5), (c.y+0.5)-(ty+0.5));
      if (d<bd){ bd=d; best={x:c.x+0.5,y:c.y+0.5,cannon:c}; }
    }
    return best; // may be null if no guns available
  }

  function handleCombatInput(p, owner){
    let nx=p.x, ny=p.y;
    if (owner===1){
      if (pressedKey('w')) ny--;
      if (pressedKey('s')) ny++;
      if (pressedKey('a')) nx--;
      if (pressedKey('d')) nx++;
  if (pressedKey('u','U') && playerFireCD[owner] <= 0){
        const gun = nearestGunPos(owner, p.x, p.y);
        if (gun){
          const dx = (p.x+0.5) - gun.x;
          const dy = (p.y+0.5) - gun.y;
          const dist = Math.hypot(dx,dy);
          if (dist > 0.2){
            const vx = (dx/dist) * BULLET_SPEED;
            const vy = (dy/dist) * BULLET_SPEED;
            bullets.push({x:gun.x, y:gun.y, vx, vy, owner, life:BULLET_LIFE});
    if (gun.cannon) gun.cannon.cd = CANNON_RELOAD;
            playerFireCD[owner] = PLAYER_FIRE_COOLDOWN;
          }
        }
      }
    } else {
      if (pressedKey('ArrowUp'))    ny--;
      if (pressedKey('ArrowDown'))  ny++;
      if (pressedKey('ArrowLeft'))  nx--;
      if (pressedKey('ArrowRight')) nx++;
  if ((pressedCode('Numpad9') || pressedKey('9')) && playerFireCD[owner] <= 0){
        const gun = nearestGunPos(owner, p.x, p.y);
        if (gun){
          const dx = (p.x+0.5) - gun.x;
          const dy = (p.y+0.5) - gun.y;
          const dist = Math.hypot(dx,dy);
          if (dist > 0.2){
            const vx = (dx/dist) * BULLET_SPEED;
            const vy = (dy/dist) * BULLET_SPEED;
            bullets.push({x:gun.x, y:gun.y, vx, vy, owner, life:BULLET_LIFE});
    if (gun.cannon) gun.cannon.cd = CANNON_RELOAD;
            playerFireCD[owner] = PLAYER_FIRE_COOLDOWN;
          }
        }
      }
    }
    // free cursor across whole map; clamp to bounds only
    nx = Math.max(0, Math.min(COLS-1, nx));
    ny = Math.max(0, Math.min(ROWS-1, ny));
    p.x=nx; p.y=ny;
  }


  // Dummy combat/repair logic for the skeleton (just timers and a small decay)
  function update(dt){
    animTime += dt;
    // ambient birds update and occasional spawn (runs even when paused)
    birdSpawnTimer -= dt;
    if (birdSpawnTimer <= 0){
      // spawn 0-1 birds occasionally
      if (Math.random() < 0.7){
        const edge = Math.floor(Math.random()*4); // 0=left,1=right,2=top,3=bottom
        let x, y, dirX, dirY;
        if (edge===0){ x = -1.5; y = 1 + Math.random()*(ROWS-2); dirX = 1; dirY = (Math.random()*2-1)*0.4; }
        else if (edge===1){ x = COLS+1.5; y = 1 + Math.random()*(ROWS-2); dirX = -1; dirY = (Math.random()*2-1)*0.4; }
        else if (edge===2){ x = 1 + Math.random()*(COLS-2); y = -1.5; dirX = (Math.random()*2-1)*0.4; dirY = 1; }
        else { x = 1 + Math.random()*(COLS-2); y = ROWS+1.5; dirX = (Math.random()*2-1)*0.4; dirY = -1; }
        // normalize dir
        const dn = Math.hypot(dirX,dirY) || 1; dirX/=dn; dirY/=dn;
        const speed = 3 + Math.random()*3; // tiles/sec
        const vx = dirX*speed, vy = dirY*speed;
        const amp = 0.08 + Math.random()*0.16; // bob amplitude
        const phase = Math.random()*Math.PI*2;
        const scale = 0.7 + Math.random()*0.6; // visual size multiplier
        const tint = Math.random()<0.5 ? '#2b2b2b' : '#3a3a3a';
        const flap = Math.random()*Math.PI*2; const flapSpeed = 10 + Math.random()*6; // flaps per second-ish
        birds.push({x, y, vx, vy, amp, phase, scale, tint, flap, flapSpeed});
      }
      birdSpawnTimer = 3 + Math.random()*5;
    }
    for (let i=birds.length-1; i>=0; i--){
      const b = birds[i];
      b.x += b.vx*dt; b.y += b.vy*dt;
      b.phase += dt*6;
      b.flap += dt*b.flapSpeed;
      // drift vertical slightly with sine
      b.y += Math.sin(b.phase)*0.01;
      if (b.x < -2 || b.x > COLS+2 || b.y < -2 || b.y > ROWS+2) birds.splice(i,1);
    }
    if (GAME_RUNNING && !GAME_PAUSED){
      // Process Build inputs before checking timer to ensure last-moment placements count
      if (phase === PHASES.BUILD){
        handleBuildInput(P1,1);
        handleBuildInput(P2,2);
      }
      // Decrement timer and handle end-of-phase transitions
      phaseTime -= dt;
      if (phaseTime <= 0){
        if (phase === PHASES.BUILD){
          // compute enclosed land and check lose condition immediately at end of Build
          computeTerritories();
          const t1 = territory[1] ? territory[1].size : 0;
          const t2 = territory[2] ? territory[2].size : 0;
          if (t1===0 && t2===0){ declareWinner(0); return; }
          if (t1===0){ declareWinner(2); return; }
          if (t2===0){ declareWinner(1); return; }
          phase = PHASES.CANNONS; phaseTime = PHASE_DUR.CANNONS; cannonsPlacedThisRound={1:0,2:0};
        } else if (phase === PHASES.CANNONS){
          phase = PHASES.COMBAT; phaseTime = PHASE_DUR.COMBAT;
          // init combat state
          bullets.length = 0;
          playerFireCD = {1:0,2:0};
        } else if (phase === PHASES.COMBAT){
          // move cursors to castle centers
          if (P1.hasCastle){ P1.x = P1.castle.x; P1.y = P1.castle.y; }
          if (P2.hasCastle){ P2.x = P2.castle.x; P2.y = P2.castle.y; }
          phase = PHASES.RESOLVE; phaseTime = PHASE_DUR.RESOLVE;
        }
      }

      if (phase === PHASES.CANNONS){
        handleCannonsInput(P1,1);
        handleCannonsInput(P2,2);
      } else if (phase === PHASES.COMBAT){
        // tick player fire cooldowns
        playerFireCD[1] = Math.max(0, playerFireCD[1]-dt);
        playerFireCD[2] = Math.max(0, playerFireCD[2]-dt);
        // tick cannon reloads
        for (const c of cannons){ c.cd = Math.max(0, (c.cd||0) - dt); }
        // Manual aiming and shooting
        handleCombatInput(P1,1);
        handleCombatInput(P2,2);
        // Update bullets
        for (let i=bullets.length-1; i>=0; i--){
          const b = bullets[i];
          b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
          let hit = false;
          // out of bounds
          if (b.x<0||b.y<0||b.x>COLS||b.y>ROWS || b.life<=0){ bullets.splice(i,1); continue; }
          // hit enemy wall/fence tile
          const tx = Math.max(0, Math.min(COLS-1, Math.floor(b.x)));
          const ty = Math.max(0, Math.min(ROWS-1, Math.floor(b.y)));
          if (grid[ty][tx]!==0 && grid[ty][tx] !== b.owner){
            const destroyedOwner = grid[ty][tx];
            grid[ty][tx] = 0; spawnImpactParticles(tx,ty,b.owner); spawnDebrisParticles(tx,ty,destroyedOwner); spawnDustParticles(tx,ty); addShake(SHAKE_WALL_HIT_MAG,SHAKE_WALL_HIT_DUR); bullets.splice(i,1); computeTerritories(); continue;
          }
          if (hit) bullets.splice(i,1);
        }
      } else if (phase === PHASES.RESOLVE){
        // Let remaining bullets finish flying; when none remain, jump to BUILD
        for (let i=bullets.length-1; i>=0; i--){
          const b = bullets[i];
          b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
          // out of bounds or expired
          if (b.x<0||b.y<0||b.x>COLS||b.y>ROWS || b.life<=0){ bullets.splice(i,1); continue; }
          // collide with enemy fences
          const tx = Math.max(0, Math.min(COLS-1, Math.floor(b.x)));
          const ty = Math.max(0, Math.min(ROWS-1, Math.floor(b.y)));
    if (grid[ty][tx]!==0 && grid[ty][tx] !== b.owner){ const destroyedOwner=grid[ty][tx]; grid[ty][tx]=0; spawnImpactParticles(tx,ty,b.owner); spawnDebrisParticles(tx,ty,destroyedOwner); spawnDustParticles(tx,ty); addShake(SHAKE_WALL_HIT_MAG,SHAKE_WALL_HIT_DUR); bullets.splice(i,1); computeTerritories(); }
        }
        if (bullets.length===0){
      // No winner checks here; return to BUILD and allow players to rebuild
      phase = PHASES.BUILD; phaseTime = PHASE_DUR.BUILD; resetBag(P1); resetBag(P2);
        }
      } else if (phase === PHASES.GAMEOVER){
        if (pressedKey('Enter') || pressedKey(' ')){
          startNewRound(true);
        }
      }
      // update visual particles/ shake only when running
      updateParticles(dt);
      updateShake(dt);
    }

    // UI always updates
    if (!GAME_RUNNING){
      phaseEl.textContent = 'READY';
    } else if (GAME_PAUSED){
      phaseEl.textContent = 'PAUSED';
    } else if (phase===PHASES.GAMEOVER){
      phaseEl.textContent = (winner===0 ? 'GAME OVER - DRAW' : `GAME OVER - P${winner} WINS`) + '  (Press Enter to start next round)';
    } else {
      phaseEl.textContent = phase;
    }
    timeEl.textContent  = phaseTime.toFixed(1);
    p1El.textContent    = wins[1];
    p2El.textContent    = wins[2];
    // clear one-shot keys
    keysPressed = new Set();
    codesPressed = new Set();
  }

  function drawGrid(){
    ctx.save();
    // apply screen shake
    let ox=0, oy=0;
    if (shake.t>0){
      const k = (shake.t / Math.max(shake.dur, 0.0001));
      const m = shake.mag * k * k * 0.6; // quadratic decay and reduced amplitude
      ox = (Math.random()*2-1) * m;
      oy = (Math.random()*2-1) * m;
    }
    ctx.translate(MARGIN_X + ox, MARGIN_Y + oy);
    // tiles (land/water and placed fences)
    for (let y=0;y<ROWS;y++){
      for (let x=0;x<COLS;x++){
        const gx = x*TILE, gy = y*TILE;
        const isWater = terrain[y][x]===1;
  if (isWater){
          // water base
          ctx.fillStyle = (x+y)%2===0 ? '#0b2840' : '#0a2338';
          ctx.fillRect(gx,gy,TILE-1,TILE-1);
          // animated shimmer
          ctx.strokeStyle = 'rgba(140,200,255,0.18)';
          ctx.lineWidth = Math.max(1, Math.floor(TILE*0.05));
          ctx.beginPath();
          const t = animTime*1.1 + x*0.3;
          const yy = gy + (TILE*0.2) + (Math.sin(t + y*0.6)*TILE*0.15);
          ctx.moveTo(gx+TILE*0.15, yy);
          ctx.lineTo(gx+TILE*0.85, yy + TILE*0.06);
          ctx.stroke();
        } else {
          const midCol = Math.floor(COLS/2);
          const LAND_STYLE = (x < midCol) ? LAND_STYLE_LEFT : LAND_STYLE_RIGHT;
          if (LAND_STYLE==='antique'){
            drawAntiqueLandTile(x,y);
          } else if (LAND_STYLE==='swamp'){
            drawSwampLandTile(x,y);
          } else {
            // legacy tropical land
            ctx.fillStyle = (x+y)%2===0 ? '#10361f' : '#0f321c';
            ctx.fillRect(gx,gy,TILE-1,TILE-1);
            // subtle shading (no strong triangles)
            ctx.fillStyle = 'rgba(255,255,255,0.03)';
            ctx.fillRect(gx, gy, TILE-1, Math.max(1,Math.floor(TILE*0.15)));
            ctx.fillStyle = 'rgba(0,0,0,0.05)';
            ctx.fillRect(gx + Math.floor(TILE*0.85), gy, Math.max(1,Math.floor(TILE*0.15)), TILE-1);
            // micro speckles
            const seed = ((x*73856093) ^ (y*19349663)) >>> 0;
            const dots = (seed & 3);
            for (let d=0; d<dots; d++){
              const rx = (seed >> (8+d)) & 15; const ry = (seed >> (12+d)) & 15;
              ctx.fillStyle = d%2===0 ? 'rgba(40,100,60,0.22)' : 'rgba(30,80,50,0.20)';
              ctx.fillRect(gx + 2 + (rx/15)*(TILE-4), gy + 2 + (ry/15)*(TILE-4), 1, 1);
            }
            // soft shoreline highlight
            const w = Math.max(1, Math.floor(TILE*0.08));
            ctx.strokeStyle = 'rgba(180,220,255,0.1)'; ctx.lineWidth = w;
            if (y>0 && terrain[y-1][x]===1){ ctx.beginPath(); ctx.moveTo(gx,gy); ctx.lineTo(gx+TILE-1,gy); ctx.stroke(); }
            if (y<ROWS-1 && terrain[y+1][x]===1){ ctx.beginPath(); ctx.moveTo(gx,gy+TILE-1); ctx.lineTo(gx+TILE-1,gy+TILE-1); ctx.stroke(); }
            if (x>0 && terrain[y][x-1]===1){ ctx.beginPath(); ctx.moveTo(gx,gy); ctx.lineTo(gx,gy+TILE-1); ctx.stroke(); }
            if (x<COLS-1 && terrain[y][x+1]===1){ ctx.beginPath(); ctx.moveTo(gx+TILE-1,gy); ctx.lineTo(gx+TILE-1,gy+TILE-1); ctx.stroke(); }
          }
        }
        // Always-on captured territory tint (banana-farm feel)
        if (terrain[y][x]===0){
          const k = keyXY(x,y);
          if (territory[1] && territory[1].has(k)){
            ctx.fillStyle = 'rgba(214,255,170,0.25)';
            ctx.fillRect(gx, gy, TILE-1, TILE-1);
          }
          if (territory[2] && territory[2].has(k)){
            ctx.fillStyle = 'rgba(190,245,130,0.22)';
            ctx.fillRect(gx, gy, TILE-1, TILE-1);
          }
        }
        if (grid[y][x]===1 || grid[y][x]===2){
          const owner = grid[y][x];
          const style = getWallStyleFor(owner);
          if (style==='banana_hedge'){
            drawBananaHedgeTile(x,y,owner);
          } else if (style==='rock'){
            drawRockWallTile(x,y,owner);
          } else if (style==='log'){
            drawLogWallTile(x,y,owner);
          } else {
            // Bamboo/vine fence with depth and lashings
            const tint = grid[y][x]===1 ? '#3ddc84' : '#4ea1ff';
            const wood = '#7b5a3a';
            const woodDark = '#4a3522';
            const rope = '#caa57a';
            const vine = '#2fa84e';
            const w = Math.max(2, Math.floor(TILE*0.12));
            // posts
            ctx.fillStyle = wood;
            ctx.fillRect(gx+2, gy+2, w, TILE-4);
            ctx.fillRect(gx+TILE-w-2, gy+2, w, TILE-4);
            // post shading
            ctx.fillStyle = woodDark;
            ctx.fillRect(gx+2, gy+2, Math.max(1,Math.floor(w*0.35)), TILE-4);
            ctx.fillRect(gx+TILE-w-2 + Math.max(1,Math.floor(w*0.65)), gy+2, Math.max(1,Math.floor(w*0.35)), TILE-4);
            // cross bars (vines/rope)
            ctx.strokeStyle = vine; ctx.lineWidth = Math.max(1, Math.floor(TILE*0.08));
            ctx.beginPath();
            ctx.moveTo(gx+3, gy+TILE*0.35); ctx.lineTo(gx+TILE-3, gy+TILE*0.35);
            ctx.moveTo(gx+3, gy+TILE*0.65); ctx.lineTo(gx+TILE-3, gy+TILE*0.65);
            ctx.stroke();
            // lashings at joints
            ctx.strokeStyle = rope; ctx.lineWidth = Math.max(1, Math.floor(TILE*0.05));
            ctx.beginPath();
            ctx.moveTo(gx+2+w*0.4, gy+TILE*0.33); ctx.lineTo(gx+2+w*0.1, gy+TILE*0.42);
            ctx.moveTo(gx+2+w*0.4, gy+TILE*0.63); ctx.lineTo(gx+2+w*0.1, gy+TILE*0.72);
            ctx.moveTo(gx+TILE-w-2+w*0.6, gy+TILE*0.33); ctx.lineTo(gx+TILE-w-2+w*0.9, gy+TILE*0.42);
            ctx.moveTo(gx+TILE-w-2+w*0.6, gy+TILE*0.63); ctx.lineTo(gx+TILE-w-2+w*0.9, gy+TILE*0.72);
            ctx.stroke();
            // inner translucent fill to give body
            ctx.fillStyle = 'rgba(80,120,80,0.08)';
            ctx.fillRect(gx+2+w, gy+2, TILE-2*(w+2), TILE-4);
            // highlight frame
            ctx.strokeStyle = 'rgba(255,255,255,0.2)'; ctx.lineWidth = Math.max(1, Math.floor(TILE*0.04));
            ctx.beginPath(); ctx.moveTo(gx+2, gy+2); ctx.lineTo(gx+TILE-2, gy+2); ctx.stroke();
            ctx.beginPath(); ctx.moveTo(gx+2, gy+2); ctx.lineTo(gx+2, gy+TILE-2); ctx.stroke();
            // owner tint outline
            ctx.strokeStyle = tint; ctx.lineWidth = Math.max(1, Math.floor(TILE*0.06));
            ctx.strokeRect(gx+2, gy+2, TILE-4, TILE-4);
          }
        }
      }
    }
  // Antique land renderer (parchment + hachures + ink shoreline)
  function drawAntiqueLandTile(x,y){
    const gx=x*TILE, gy=y*TILE, s=TILE;
    // Base parchment tones with slight per-tile variance
    const seed = ((x*73856093) ^ (y*19349663)) >>> 0;
    const baseIdx = seed & 3;
    const bases = ['#e7dbb8','#e3d6b1','#ddcda7','#e9dfc1'];
    ctx.fillStyle = bases[baseIdx];
    ctx.fillRect(gx,gy,s-1,s-1);
    // Paper grain: a couple of faint passes
    ctx.fillStyle = 'rgba(120,95,60,0.06)';
    ctx.fillRect(gx, gy + Math.floor(s*0.55), s-1, Math.max(1,Math.floor(s*0.06)));
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    ctx.fillRect(gx + Math.floor(s*0.10), gy + Math.floor(s*0.12), Math.max(1,Math.floor(s*0.12)), Math.max(1,Math.floor(s*0.08)));
    // Stippling
    const dots = 2 + (seed & 1);
    for (let d=0; d<dots; d++){
      const rx = (seed >> (8+d)) & 15; const ry = (seed >> (12+d)) & 15;
      ctx.fillStyle = 'rgba(90,70,45,0.20)';
      ctx.fillRect(gx + 2 + (rx/15)*(s-4), gy + 2 + (ry/15)*(s-4), 1, 1);
    }
    // Gentle contour lines (curved strokes)
    ctx.strokeStyle = 'rgba(90,70,45,0.22)'; ctx.lineWidth = Math.max(1, Math.floor(s*0.03));
    const cN = 1 + ((seed>>4)&1);
    for (let i=0;i<cN;i++){
      const y0 = gy + Math.floor(s*(0.25 + 0.45*((seed>>(6+i))&3)/3));
      const cx = gx + s*0.5 + (((seed>>(10+i))&7)-3)*0.06*s;
      ctx.beginPath();
      ctx.moveTo(gx + s*0.05, y0);
      ctx.quadraticCurveTo(cx, y0 - s*0.18, gx + s*0.95, y0 - s*0.04);
      ctx.stroke();
    }
    // Hachures (short diagonal strokes)
    ctx.strokeStyle = 'rgba(90,70,45,0.28)'; ctx.lineWidth = Math.max(1, Math.floor(s*0.02));
    const hN = 3 + ((seed>>2)&3);
    for (let i=0;i<hN;i++){
      const fx = gx + Math.floor(s*(0.15 + 0.7*((seed>>(14+i))&15)/15));
      const fy = gy + Math.floor(s*(0.15 + 0.7*((seed>>(20+i))&15)/15));
      const len = Math.max(3, Math.floor(s*0.22));
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      ctx.lineTo(fx - len*0.6, fy + len*0.6);
      ctx.stroke();
    }
    // Ink coastline along edges touching water
    const lw = Math.max(1, Math.floor(s*0.07));
    ctx.strokeStyle = 'rgba(40,28,18,0.65)'; ctx.lineWidth = lw;
    const inset = 0.5;
    if (y>0 && terrain[y-1][x]===1){ ctx.beginPath(); ctx.moveTo(gx+inset,gy+inset); ctx.lineTo(gx+s-1-inset,gy+inset); ctx.stroke(); }
    if (y<ROWS-1 && terrain[y+1][x]===1){ ctx.beginPath(); ctx.moveTo(gx+inset,gy+s-1-inset); ctx.lineTo(gx+s-1-inset,gy+s-1-inset); ctx.stroke(); }
    if (x>0 && terrain[y][x-1]===1){ ctx.beginPath(); ctx.moveTo(gx+inset,gy+inset); ctx.lineTo(gx+inset,gy+s-1-inset); ctx.stroke(); }
    if (x<COLS-1 && terrain[y][x+1]===1){ ctx.beginPath(); ctx.moveTo(gx+s-1-inset,gy+inset); ctx.lineTo(gx+s-1-inset,gy+s-1-inset); ctx.stroke(); }
  }

  // Swamp land renderer (mossy tones, puddles, reeds, dark shoreline)
  function drawSwampLandTile(x,y){
    const gx=x*TILE, gy=y*TILE, s=TILE;
    const seed = ((x*2654435761) ^ (y*1013904223)) >>> 0;
    // Base mossy greens
    const bases = ['#1e3326','#203628','#233a2b','#263e2e'];
    ctx.fillStyle = bases[seed & 3];
    ctx.fillRect(gx,gy,s-1,s-1);
    // Murky puddle patches
    if (((seed>>3)&7)===0){
      ctx.fillStyle = 'rgba(20,40,30,0.45)';
      ctx.beginPath();
      ctx.ellipse(gx + s*0.55, gy + s*0.62, s*0.26, s*0.14, 0, 0, Math.PI*2);
      ctx.fill();
      // subtle ripple
      ctx.strokeStyle = 'rgba(120,180,140,0.12)'; ctx.lineWidth = Math.max(1, Math.floor(s*0.03));
      ctx.beginPath(); ctx.ellipse(gx + s*0.55, gy + s*0.62, s*0.30, s*0.17, 0, 0, Math.PI*2); ctx.stroke();
    }
    // Reeds/grass clumps
    const clumps = 1 + ((seed>>6)&1);
    ctx.strokeStyle = 'rgba(80,130,90,0.65)'; ctx.lineWidth = Math.max(1, Math.floor(s*0.04));
    for (let i=0;i<clumps;i++){
      const rx = 0.15 + 0.7*(((seed>>(10+i))&15)/15);
      const ry = 0.35 + 0.4*(((seed>>(14+i))&15)/15);
      const cx = gx + s*rx, cy = gy + s*ry;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.quadraticCurveTo(cx - s*0.12, cy - s*0.18, cx - s*0.06, cy - s*0.30);
      ctx.moveTo(cx+2, cy);
      ctx.quadraticCurveTo(cx + s*0.10, cy - s*0.18, cx + s*0.04, cy - s*0.30);
      ctx.stroke();
    }
    // Dark shoreline ink near water
    const lw = Math.max(1, Math.floor(s*0.06));
    ctx.strokeStyle = 'rgba(10,18,12,0.6)'; ctx.lineWidth = lw;
    if (y>0 && terrain[y-1][x]===1){ ctx.beginPath(); ctx.moveTo(gx,gy); ctx.lineTo(gx+s-1,gy); ctx.stroke(); }
    if (y<ROWS-1 && terrain[y+1][x]===1){ ctx.beginPath(); ctx.moveTo(gx,gy+s-1); ctx.lineTo(gx+s-1,gy+s-1); ctx.stroke(); }
    if (x>0 && terrain[y][x-1]===1){ ctx.beginPath(); ctx.moveTo(gx,gy); ctx.lineTo(gx,gy+s-1); ctx.stroke(); }
    if (x<COLS-1 && terrain[y][x+1]===1){ ctx.beginPath(); ctx.moveTo(gx+s-1,gy); ctx.lineTo(gx+s-1,gy+s-1); ctx.stroke(); }
  }

  // Rock wall tile renderer (masonry/stone)
  function drawRockWallTile(x,y,owner){
    const gx=x*TILE, gy=y*TILE; const s=TILE;
    // Base block
    ctx.fillStyle = '#7a7f85';
    ctx.fillRect(gx+1, gy+1, s-2, s-2);
    // Stone mottling
    const seed = ((x*2654435761) ^ (y*1013904223)) >>> 0;
    const specks = 8 + (seed & 5);
    for (let i=0;i<specks;i++){
      const rx = (seed>>(8+i)) & 15; const ry = (seed>>(12+i)) & 15;
      const sz = Math.max(2, Math.floor(s*0.08));
      ctx.fillStyle = i%2===0 ? 'rgba(50,55,60,0.35)' : 'rgba(230,235,240,0.20)';
      ctx.fillRect(gx + 2 + (rx/15)*(s-4), gy + 2 + (ry/15)*(s-4), sz, sz);
    }
    // Mortar seams grid (chunkier stones)
    ctx.strokeStyle = 'rgba(20,20,20,0.45)';
    ctx.lineWidth = Math.max(1, Math.floor(s*0.06));
    const rows = 2, cols = 2;
    for (let r=1;r<rows;r++){
      const yy = gy + Math.floor(r*(s/(rows)));
      ctx.beginPath(); ctx.moveTo(gx+1, yy); ctx.lineTo(gx+s-1, yy); ctx.stroke();
    }
    for (let c=1;c<cols;c++){
      const xx = gx + Math.floor(c*(s/(cols)));
      ctx.beginPath(); ctx.moveTo(xx, gy+1); ctx.lineTo(xx, gy+s-1); ctx.stroke();
    }
    // Random fissures
    ctx.strokeStyle = 'rgba(10,10,10,0.55)'; ctx.lineWidth = Math.max(1, Math.floor(s*0.03));
    const cracks = 2 + ((seed>>2)&2);
    for (let k=0;k<cracks;k++){
      const x0 = gx + Math.floor((0.15 + 0.7*((seed>>(14+k))&15)/15)*s);
      const y0 = gy + Math.floor((0.15 + 0.7*((seed>>(20+k))&15)/15)*s);
      ctx.beginPath(); ctx.moveTo(x0, y0);
      ctx.lineTo(x0 + Math.floor(s*0.35)*(k%2?1:-1), y0 + Math.floor(s*0.20));
      ctx.stroke();
    }
    // Owner accent line on top edge for readability
    ctx.strokeStyle = owner===1 ? 'rgba(61,220,132,0.9)' : 'rgba(78,161,255,0.9)';
    ctx.lineWidth = Math.max(1, Math.floor(s*0.06));
    ctx.beginPath(); ctx.moveTo(gx+2, gy+2); ctx.lineTo(gx+s-2, gy+2); ctx.stroke();
    // Outer outline
    ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = Math.max(1, Math.floor(s*0.05));
    ctx.strokeRect(gx+1, gy+1, s-2, s-2);
  }

  // Banana hedge wall tile renderer
  function drawBananaHedgeTile(x,y,owner){
    const gx=x*TILE, gy=y*TILE; const s=TILE;
    // base soft shadow
    ctx.fillStyle='rgba(0,0,0,0.18)';
    ctx.beginPath(); ctx.ellipse(gx+s*0.52, gy+s*0.86, s*0.40, s*0.18, 0, 0, Math.PI*2); ctx.fill();
    // draw a cluster of 3 trunks for a fuller hedge
    const sway = Math.sin(animTime*1.0 + (x*2+y)*0.5) * s*0.03;
    const trunks = [
      { cx: gx + s*0.33 + sway*0.6, top: gy + s*0.28, h: s*0.50 },
      { cx: gx + s*0.50 + sway*0.8, top: gy + s*0.24, h: s*0.54 },
      { cx: gx + s*0.67 + sway*0.5, top: gy + s*0.30, h: s*0.48 },
    ];
    for (const t of trunks){
      const tw = Math.max(3, Math.floor(s*0.14));
      // trunk core
      ctx.fillStyle = '#6f4f33';
      ctx.fillRect(t.cx - tw/2, t.top, tw, t.h);
      // trunk highlight
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(t.cx - tw/2 + 1, t.top + 2, Math.max(1,Math.floor(tw*0.35)), t.h - 4);
    }
    // layered canopies with highlights for volume
    function canopy(cx, cy, rx, ry, c1, c2){
      ctx.fillStyle = c1; ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI*2); ctx.fill();
      ctx.fillStyle = c2; ctx.beginPath(); ctx.ellipse(cx - rx*0.25, cy - ry*0.25, rx*0.7, ry*0.55, 0, 0, Math.PI*2); ctx.fill();
    }
    canopy(gx + s*0.50 + sway, gy + s*0.28, s*0.50, s*0.28, '#247d45', '#2d9b56');
    canopy(gx + s*0.35 + sway*0.7, gy + s*0.22, s*0.34, s*0.20, '#1f6e3c', '#278c4c');
    canopy(gx + s*0.68 + sway*1.1, gy + s*0.24, s*0.32, s*0.18, '#1f6e3c', '#278c4c');
    // leaf fronds (strokes) for texture
    ctx.strokeStyle = 'rgba(255,255,255,0.08)'; ctx.lineWidth = Math.max(1, Math.floor(s*0.03));
    for (let i=0;i<5;i++){
      const a = i*0.4 + (x+y)*0.1; const r = s*0.22;
      const cx = gx + s*0.50 + sway*0.8; const cy = gy + s*0.28;
      ctx.beginPath(); ctx.arc(cx, cy, r, a, a+0.6); ctx.stroke();
    }
    // banana bunch accents (two arcs)
    ctx.strokeStyle = '#f5d449'; ctx.lineWidth = Math.max(1, Math.floor(s*0.05));
    ctx.beginPath(); ctx.arc(gx + s*0.40, gy + s*0.36, s*0.08, Math.PI*0.2, Math.PI*0.95); ctx.stroke();
    ctx.beginPath(); ctx.arc(gx + s*0.58, gy + s*0.40, s*0.07, Math.PI*0.1, Math.PI*1.0); ctx.stroke();
    // owner ribbon band across center trunks
    const bandH = Math.max(2,Math.floor(s*0.08));
    ctx.fillStyle = owner===1 ? '#3ddc84' : '#4ea1ff';
    ctx.fillRect(gx + s*0.28, gy + s*0.52, s*0.44, bandH);
    // subtle outline to ensure tile readability
    ctx.strokeStyle = owner===1 ? 'rgba(61,220,132,0.85)' : 'rgba(78,161,255,0.85)';
    ctx.lineWidth = Math.max(1, Math.floor(s*0.06));
    ctx.strokeRect(gx+1, gy+1, s-2, s-2);
  }

  // Log wall tile renderer (stacked timber)
  function drawLogWallTile(x,y,owner){
    const gx=x*TILE, gy=y*TILE; const s=TILE;
    // vertical palisade: multiple upright logs with rounded tops
    const count = 4; // number of uprights across the tile
    const margin = 3; const gap = 2;
    const usable = s - margin*2 - gap*(count-1);
    const w = Math.max(2, Math.floor(usable / count));
    for (let i=0;i<count;i++){
      const x0 = gx + margin + i*(w+gap);
      // body
      ctx.fillStyle = '#7b5a3a';
      ctx.fillRect(x0, gy+3, w, s-6);
      // rounded top
      ctx.fillStyle = '#6f4f33';
      ctx.beginPath(); ctx.ellipse(x0 + w/2, gy+3, w/2, Math.max(2,Math.floor(w*0.5)), 0, 0, Math.PI); ctx.fill();
      // highlight strip
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(x0+1, gy+5, Math.max(1,Math.floor(w*0.35)), s-10);
      // grain lines
      ctx.strokeStyle = 'rgba(0,0,0,0.10)'; ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x0+Math.max(1,Math.floor(w*0.2)), gy + s*0.55); ctx.lineTo(x0+w-Math.max(1,Math.floor(w*0.2)), gy + s*0.55);
      ctx.moveTo(x0+Math.max(1,Math.floor(w*0.2)), gy + s*0.35); ctx.lineTo(x0+w-Math.max(1,Math.floor(w*0.2)), gy + s*0.35);
      ctx.stroke();
    }
    // top lash in owner color
    ctx.fillStyle = owner===1 ? '#3ddc84' : '#4ea1ff';
    ctx.fillRect(gx+2, gy+Math.floor(s*0.18), s-4, Math.max(2, Math.floor(s*0.08)));
    // base lash shadow
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.fillRect(gx+2, gy+s-6, s-4, 2);
    // outline
    ctx.strokeStyle = owner===1 ? 'rgba(61,220,132,0.8)' : 'rgba(78,161,255,0.8)';
    ctx.lineWidth = Math.max(1, Math.floor(s*0.05));
    ctx.strokeRect(gx+1, gy+1, s-2, s-2);
  }

  // huts (draw above ground, below walls for now)
    function drawHutTile(x,y){
      const gx=x*TILE, gy=y*TILE;
      const pad = Math.max(2, Math.floor(TILE*0.12));
      const baseX=gx+pad, baseY=gy+pad*1.2, baseW=TILE-2*pad, baseH=TILE-2*pad*1.4;
      // shadow
      ctx.fillStyle='rgba(0,0,0,0.18)';
      ctx.beginPath();
      ctx.ellipse(gx+TILE*0.58, gy+TILE*0.72, TILE*0.28, TILE*0.16, 0, 0, Math.PI*2);
      ctx.fill();
      // base walls
      ctx.fillStyle = '#7a5230';
      ctx.strokeStyle = '#3a2a1a';
      ctx.lineWidth = Math.max(1, Math.floor(TILE*0.06));
      ctx.fillRect(baseX, baseY, baseW, baseH);
      ctx.strokeRect(baseX, baseY, baseW, baseH);
      // roof (thatch triangle)
      const roofH = Math.max(6, Math.floor(TILE*0.35));
      ctx.fillStyle = '#b25b1e';
      ctx.strokeStyle = '#5a2b12';
      ctx.beginPath();
      ctx.moveTo(baseX - pad*0.4, baseY+Math.max(2,Math.floor(TILE*0.04)));
      ctx.lineTo(baseX+baseW+pad*0.4, baseY+Math.max(2,Math.floor(TILE*0.04)));
      ctx.lineTo(baseX+baseW*0.5, baseY - roofH);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // door
      const doorW = Math.max(4, Math.floor(baseW*0.22));
      const doorH = Math.max(6, Math.floor(baseH*0.55));
      const doorX = baseX + baseW*0.5 - doorW*0.5;
      const doorY = baseY + baseH - doorH;
      ctx.fillStyle = '#2d1f12';
      ctx.fillRect(doorX, doorY, doorW, doorH);
      // window
      const win = Math.max(3, Math.floor(baseW*0.18));
      ctx.fillStyle = '#d6eaf8';
      ctx.fillRect(baseX+baseW*0.18, baseY+baseH*0.28, win, win);
    }
    for (const h of HUTS){ drawHutTile(h.x,h.y); }

    // castles (player main hut) if placed
    function drawCastle(p, accent){
      if (!p.hasCastle) return;
      const style = (p===P1) ? CASTLE_STYLE_P1 : CASTLE_STYLE_P2;
      if (style==='castle') return drawStoneKeep(p, accent);
      if (style==='temple') return drawTemple(p, accent);
      return drawHut(p, accent);
    }

    function drawHut(p, accent){
      const {x,y}=p.castle;
      const gx=x*TILE, gy=y*TILE;
      const pad = Math.max(2, Math.floor(TILE*0.10));
      const baseX=gx+pad, baseY=gy+pad*1.0, baseW=TILE-2*pad, baseH=TILE-2*pad*1.2;
      // shadow
      ctx.fillStyle='rgba(0,0,0,0.22)';
      ctx.beginPath(); ctx.ellipse(gx+TILE*0.58, gy+TILE*0.75, TILE*0.30, TILE*0.18, 0, 0, Math.PI*2); ctx.fill();
      // base
      ctx.fillStyle = '#8b5a2b'; ctx.strokeStyle = '#3f2b16'; ctx.lineWidth = Math.max(1, Math.floor(TILE*0.07));
      ctx.fillRect(baseX, baseY, baseW, baseH); ctx.strokeRect(baseX, baseY, baseW, baseH);
      // roof
      const roofH = Math.max(6, Math.floor(TILE*0.42));
      ctx.fillStyle = '#c06e24'; ctx.strokeStyle = '#5a2b12';
      ctx.beginPath();
      ctx.moveTo(baseX - pad*0.6, baseY+Math.max(2,Math.floor(TILE*0.04)));
      ctx.lineTo(baseX+baseW+pad*0.6, baseY+Math.max(2,Math.floor(TILE*0.04)));
      ctx.lineTo(baseX+baseW*0.5, baseY - roofH);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      // door accent
      const doorW=Math.max(5,Math.floor(baseW*0.22)); const doorH=Math.max(7,Math.floor(baseH*0.56));
      const doorX=baseX+baseW*0.5-doorW*0.5; const doorY=baseY+baseH-doorH;
      ctx.fillStyle = accent; ctx.fillRect(doorX-1, doorY-1, doorW+2, doorH+2);
      ctx.fillStyle = '#2d1f12'; ctx.fillRect(doorX,doorY,doorW,doorH);
    }

    function drawStoneKeep(p, accent){
      const {x,y}=p.castle; const gx=x*TILE, gy=y*TILE; const s=TILE;
      const pad = Math.max(2, Math.floor(s*0.10));
      const bx=gx+pad, by=gy+pad*0.8, bw=s-2*pad, bh=s-2*pad*1.1;
      // shadow
      ctx.fillStyle='rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.ellipse(gx+s*0.55, gy+s*0.78, s*0.30, s*0.16, 0, 0, Math.PI*2); ctx.fill();
      // stone body
      ctx.fillStyle = '#7a7f85'; ctx.strokeStyle = '#2a2a2a'; ctx.lineWidth = Math.max(1, Math.floor(s*0.06));
      ctx.fillRect(bx, by, bw, bh); ctx.strokeRect(bx, by, bw, bh);
      // crenellations
      const cren = Math.max(2, Math.floor(s*0.12));
      ctx.fillStyle = '#6f757b';
      for (let i=0;i<4;i++){
        const w = Math.max(3, Math.floor(bw*0.18));
        const x0 = bx + i*(bw/4) + Math.max(1,Math.floor((bw/4 - w)/2));
        ctx.fillRect(x0, by - cren, w, cren);
      }
      // door
      const dw = Math.max(5, Math.floor(bw*0.24)); const dh = Math.max(7, Math.floor(bh*0.55));
      const dx = bx + bw*0.5 - dw*0.5; const dy = by + bh - dh;
      ctx.fillStyle = accent; ctx.fillRect(dx-1, dy-1, dw+2, dh+2);
      ctx.fillStyle = '#2d1f12'; ctx.fillRect(dx,dy,dw,dh);
      // flag
      const fx = bx + bw - Math.max(3, Math.floor(s*0.10)); const fy = by - Math.max(3, Math.floor(s*0.10));
      ctx.strokeStyle = '#2a2a2a'; ctx.lineWidth = Math.max(1, Math.floor(s*0.04));
      ctx.beginPath(); ctx.moveTo(fx, by - cren - 2); ctx.lineTo(fx, fy); ctx.stroke();
      ctx.fillStyle = accent; ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(fx + Math.max(4, Math.floor(s*0.18)), fy + Math.max(3, Math.floor(s*0.10))); ctx.lineTo(fx, fy + Math.max(6, Math.floor(s*0.18))); ctx.closePath(); ctx.fill();
    }

    function drawTemple(p, accent){
      const {x,y}=p.castle; const gx=x*TILE, gy=y*TILE; const s=TILE;
      const pad = Math.max(2, Math.floor(s*0.10));
      // base platform
      const bx=gx+pad, by=gy+pad*1.0, bw=s-2*pad, bh=s-2*pad*1.2;
      ctx.fillStyle = '#c7b28a'; ctx.strokeStyle = '#6a5a3a'; ctx.lineWidth = Math.max(1, Math.floor(s*0.06));
      ctx.fillRect(bx, by, bw, bh); ctx.strokeRect(bx, by, bw, bh);
      // tiered roof (pagoda-like)
      function tier(cx, cy, w, h, c1, c2){
        ctx.fillStyle = c1; ctx.beginPath(); ctx.moveTo(cx - w/2, cy); ctx.lineTo(cx + w/2, cy); ctx.lineTo(cx, cy - h); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = c2; ctx.lineWidth = Math.max(1, Math.floor(s*0.04)); ctx.beginPath(); ctx.moveTo(cx - w/2, cy); ctx.lineTo(cx + w/2, cy); ctx.stroke();
      }
      const cx = gx + s*0.5;
      tier(cx, by + bh*0.85, bw*0.85, s*0.18, '#b84a2a', '#5a1e12');
      tier(cx, by + bh*0.62, bw*0.62, s*0.16, '#c75a34', '#5a1e12');
      tier(cx, by + bh*0.42, bw*0.38, s*0.14, '#d56a40', '#5a1e12');
      // doorway
      const dw = Math.max(5, Math.floor(bw*0.20)); const dh = Math.max(7, Math.floor(bh*0.50));
      const dx = bx + bw*0.5 - dw*0.5; const dy = by + bh - dh;
      ctx.fillStyle = accent; ctx.fillRect(dx-1, dy-1, dw+2, dh+2);
      ctx.fillStyle = '#2d1f12'; ctx.fillRect(dx,dy,dw,dh);
    }
    drawCastle(P1, '#3ddc84');
    drawCastle(P2, '#4ea1ff');

  // cannons
    function drawCannon(x,y,owner,cd){
      const gx=x*TILE, gy=y*TILE; const s=TILE;
      // wheels
      const rw = Math.max(2, Math.floor(s*0.18));
      ctx.fillStyle = '#2e2e2e';
      ctx.beginPath(); ctx.arc(gx+s*0.33, gy+s*0.78, rw, 0, Math.PI*2); ctx.fill();
      ctx.beginPath(); ctx.arc(gx+s*0.67, gy+s*0.78, rw, 0, Math.PI*2); ctx.fill();
      // carriage
      ctx.fillStyle = '#6b4b2b';
      ctx.fillRect(gx+s*0.25, gy+s*0.60, s*0.50, s*0.12);
      // barrel
      const angle = -Math.PI*0.12; // slight upward tilt
      const bx = gx + s*0.48, by = gy + s*0.56;
      const bl = s*0.55, br = Math.max(2, Math.floor(s*0.10));
      ctx.save();
      ctx.translate(bx, by); ctx.rotate(angle);
      ctx.fillStyle = '#3b3b3b';
      ctx.fillRect(-bl*0.15, -br*0.6, bl, br*1.2);
      // barrel rim
      ctx.fillStyle = '#2a2a2a';
      ctx.fillRect(-bl*0.15, -br*0.7, Math.max(2,Math.floor(s*0.08)), br*1.4);
      ctx.restore();
      // crew color stripe on carriage
      ctx.fillStyle = owner===1 ? '#3ddc84' : '#4ea1ff';
      ctx.fillRect(gx+s*0.25, gy+s*0.56, s*0.22, Math.max(2,Math.floor(s*0.06)));
      // reload arc above cannon
      if (SHOW_RELOAD_ARC){
        const t = Math.max(0, Math.min(1, 1 - (cd||0)/CANNON_RELOAD));
        const cx = gx + s*0.5, cy = gy + s*0.12, r = Math.max(3, Math.floor(s*0.22));
        ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = Math.max(1, Math.floor(TILE*0.06));
        ctx.beginPath(); ctx.arc(cx, cy, r, -Math.PI/2, -Math.PI/2 + t*2*Math.PI); ctx.stroke();
      }
    }
    for (const c of cannons){ drawCannon(c.x,c.y,c.owner,c.cd||0); }
    // tiny monkey sprites near slingshots
    function drawMonkey(x,y,owner){
      const gx=x*TILE, gy=y*TILE; const s=TILE;
      const cx=gx+s*0.25, cy=gy+s*0.78; // left of slingshot base
      const bodyR = Math.max(2, Math.floor(s*0.12));
      const headR = Math.max(2, Math.floor(s*0.14));
      // body
      ctx.fillStyle = '#5a3a1f'; ctx.beginPath(); ctx.arc(cx, cy, bodyR, 0, Math.PI*2); ctx.fill();
      // head
      ctx.fillStyle = '#6b4a2b'; ctx.beginPath(); ctx.arc(cx, cy - s*0.22, headR, 0, Math.PI*2); ctx.fill();
      // ears
      ctx.fillStyle = '#5a3a1f';
      ctx.beginPath(); ctx.arc(cx - headR*0.9, cy - s*0.22, headR*0.45, 0, Math.PI*2); ctx.fill();
      ctx.beginPath(); ctx.arc(cx + headR*0.9, cy - s*0.22, headR*0.45, 0, Math.PI*2); ctx.fill();
      // face mask
      ctx.fillStyle = '#caa57a';
      ctx.beginPath(); ctx.ellipse(cx, cy - s*0.20, headR*0.9, headR*0.7, 0, 0, Math.PI*2); ctx.fill();
      // eyes (blink occasionally)
      const blink = (Math.floor(animTime*2 + x + y) % 20)===0;
      ctx.fillStyle = '#1a1208';
      if (!blink){ ctx.fillRect(cx - headR*0.30, cy - s*0.23, 2, 2); ctx.fillRect(cx + headR*0.10, cy - s*0.23, 2, 2); }
      // mouth
      ctx.strokeStyle = '#1a1208'; ctx.lineWidth = Math.max(1, Math.floor(s*0.03));
      ctx.beginPath(); ctx.arc(cx - headR*0.10, cy - s*0.17, headR*0.35, 0, Math.PI); ctx.stroke();
      // accent band color at neck
      ctx.strokeStyle = owner===1 ? '#3ddc84' : '#4ea1ff';
      ctx.lineWidth = Math.max(1, Math.floor(s*0.04));
      ctx.beginPath(); ctx.moveTo(cx - headR*0.8, cy - s*0.05); ctx.lineTo(cx + headR*0.8, cy - s*0.05); ctx.stroke();
    }
    for (const c of cannons){ drawMonkey(c.x,c.y,c.owner); }
    // Banana plants inside captured land for more farm vibe
    function drawBananaPlant(x,y){
      const gx=x*TILE, gy=y*TILE, s=TILE; const cx=gx+s*0.5, cy=gy+s*0.75;
      // trunk
      ctx.strokeStyle = '#7a5a3a'; ctx.lineWidth = Math.max(1, Math.floor(s*0.06));
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx, cy - s*0.28); ctx.stroke();
      // leaves
      ctx.strokeStyle = '#42b36b'; ctx.lineWidth = Math.max(1, Math.floor(s*0.05));
      for (let a=-1; a<=1; a++){
        ctx.beginPath();
        ctx.moveTo(cx, cy - s*0.28);
        ctx.quadraticCurveTo(cx + a*s*0.18, cy - s*0.40, cx + a*s*0.34, cy - s*0.20);
        ctx.stroke();
      }
      // bananas (small yellow arc)
      ctx.strokeStyle = '#f7d23e'; ctx.lineWidth = Math.max(1, Math.floor(s*0.04));
      ctx.beginPath(); ctx.arc(cx + s*0.10, cy - s*0.10, s*0.06, Math.PI*0.1, Math.PI*0.9); ctx.stroke();
    }
    if (territory[1] || territory[2]){
      let seed = 0;
      for (let y=0;y<ROWS;y++){
        for (let x=0;x<COLS;x++){
          const k = keyXY(x,y);
          if ((territory[1] && territory[1].has(k)) || (territory[2] && territory[2].has(k))){
            // sparse placement
            seed = (seed*1664525 + 1013904223) >>> 0;
            if (((x*928371 + y*1237 + seed) & 7)===0){ drawBananaPlant(x,y); }
          }
        }
      }
    }
  // enemies removed

    // draw bullets as cannonballs
    for (const b of bullets){
      const gx=(b.x)*TILE, gy=(b.y)*TILE; const r = Math.max(1, Math.floor(TILE*0.10));
      ctx.fillStyle = '#3a3a3a'; ctx.beginPath(); ctx.arc(gx, gy, r, 0, Math.PI*2); ctx.fill();
    }
    // draw impact particles
    for (const p of particles){
      const alpha = Math.max(0, Math.min(1, p.life/0.6));
      ctx.fillStyle = p.clr + alpha.toFixed(2) + ')';
      ctx.fillRect((p.x)*TILE, (p.y)*TILE, Math.max(1,Math.floor(TILE*0.06)), Math.max(1,Math.floor(TILE*0.06)));
    }

    // ambient birds over the scene
    function drawBird(b){
      const px = (b.x)*TILE;
      const py = (b.y + Math.sin(b.phase)*b.amp)*TILE;
      const s = Math.max(2, Math.floor(TILE*0.10*b.scale));
      const wingLen = s * 2.0;
      const wingThickness = Math.max(1, Math.floor(TILE*0.04*b.scale));
      const ang = Math.atan2(b.vy, b.vx);
      const flapA = Math.sin(b.flap)*0.5; // +/- radians
      // draw two wings as lines rotating around body
      ctx.strokeStyle = b.tint; ctx.lineWidth = wingThickness; ctx.lineCap = 'round';
      // left wing
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + Math.cos(ang + Math.PI*0.5 + flapA)*wingLen, py + Math.sin(ang + Math.PI*0.5 + flapA)*wingLen);
      ctx.stroke();
      // right wing
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + Math.cos(ang - Math.PI*0.5 - flapA)*wingLen, py + Math.sin(ang - Math.PI*0.5 - flapA)*wingLen);
      ctx.stroke();
    }
    for (const b of birds){ drawBird(b); }

    // cursors & ghost piece
    function drawGhost(p, color, owner){
      if (phase===PHASES.BUILD && !p.hasCastle){
        // show castle placement ghost and ring outline
        const can = canPlaceCastleAt(p.x,p.y,owner);
        const gx=p.x*TILE, gy=p.y*TILE;
        const pad = Math.max(2, Math.floor(TILE*0.10));
        const baseX=gx+pad, baseY=gy+pad*1.0, baseW=TILE-2*pad, baseH=TILE-2*pad*1.2;
        ctx.globalAlpha = can ? 0.95 : 0.75;
        ctx.fillStyle = '#b88752';
        ctx.fillRect(baseX, baseY, baseW, baseH);
        ctx.globalAlpha = 1;
        // outer dark stroke then bright inner stroke for contrast
        ctx.strokeStyle = 'rgba(0,0,0,0.8)'; ctx.lineWidth = Math.max(2, Math.floor(TILE*0.10)); ctx.strokeRect(gx+2, gy+2, TILE-4, TILE-4);
        ctx.strokeStyle = can ? color : '#ff5555';
        ctx.lineWidth = Math.max(2, Math.floor(TILE*0.08));
        for (const t of ringTiles(p.x,p.y,RING_RADIUS)){
          ctx.strokeRect(t.x*TILE+2, t.y*TILE+2, TILE-4, TILE-4);
        }
      } else if (phase===PHASES.CANNONS){
        const can = canPlaceCannonAt(p.x,p.y,owner);
        const gx=p.x*TILE, gy=p.y*TILE; const pad=Math.max(2,Math.floor(TILE*0.18));
        ctx.fillStyle = can ? color+'e6' : '#ff5555dd';
        ctx.fillRect(gx+pad, gy+pad, TILE-2*pad, TILE-2*pad);
      } else if (phase===PHASES.COMBAT){
        // aim reticle
        const cx = p.x*TILE + TILE/2;
        const cy = p.y*TILE + TILE/2;
        // dual-tone outline for visibility
        ctx.strokeStyle = 'rgba(0,0,0,0.85)';
        ctx.lineWidth = Math.max(2, Math.floor(TILE*0.14));
        ctx.beginPath(); ctx.arc(cx, cy, Math.max(4, Math.floor(TILE*0.28)), 0, Math.PI*2); ctx.stroke();
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(2, Math.floor(TILE*0.10));
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(4, Math.floor(TILE*0.28)), 0, Math.PI*2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx - TILE*0.35, cy); ctx.lineTo(cx + TILE*0.35, cy);
        ctx.moveTo(cx, cy - TILE*0.35); ctx.lineTo(cx, cy + TILE*0.35);
        ctx.stroke();
      } else {
        const shape = PIECES[p.piece].map(pt=>rotatePoint(pt,p.r));
        const can = canPlaceAt(p.x,p.y,p.r,p.piece,owner);
        for (const s of shape){
          const gx=(p.x+s.x)*TILE, gy=(p.y+s.y)*TILE;
          // stronger ghost fill with border
          ctx.fillStyle = can ? color+'e0' : '#ff5555e0';
          const pad = Math.max(4, Math.floor(TILE*0.14));
          ctx.fillRect(gx+pad,gy+pad,TILE-2*pad,TILE-2*pad);
          ctx.strokeStyle = 'rgba(0,0,0,0.8)'; ctx.lineWidth = Math.max(2, Math.floor(TILE*0.10));
          ctx.strokeRect(gx+pad-1, gy+pad-1, TILE-2*pad+2, TILE-2*pad+2);
        }
      }
      // cursor box
      // outer dark then bright player color
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.lineWidth = Math.max(2, Math.floor(TILE*0.14));
      ctx.strokeRect(p.x*TILE+2, p.y*TILE+2, TILE-4, TILE-4);
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(2, Math.floor(TILE*0.10));
      ctx.strokeRect(p.x*TILE+2, p.y*TILE+2, TILE-4, TILE-4);
    }
    drawGhost(P1, P1.color, 1);
    drawGhost(P2, P2.color, 2);
    ctx.restore();

  // Enclosed land counters HUD (drawn in top margin)
  const t1 = territory[1] ? territory[1].size : 0;
  const t2 = territory[2] ? territory[2].size : 0;
  ctx.fillStyle = '#ffffff';
  ctx.font = `${Math.max(12, Math.floor(TILE*0.6))}px sans-serif`;
  ctx.textBaseline = 'top';
  const yHUD = Math.max(8, Math.floor(MARGIN_Y*0.4));
  // Left side
  ctx.textAlign = 'left';
  ctx.fillStyle = '#cfead6';
  ctx.fillText(`P1 enclosed: ${t1}`, Math.floor(MARGIN_X + 6), yHUD);
  // Right side
  ctx.textAlign = 'right';
  ctx.fillStyle = '#d0e4ff';
  ctx.fillText(`P2 enclosed: ${t2}`, Math.floor(MARGIN_X + COLS*TILE - 6), yHUD);
  }

  // Fixed timestep loop
  let last=performance.now(), acc=0, step=1/60;
  function loop(now){
    acc += Math.min(0.25, (now-last)/1000); last=now;
    while (acc>=step){ update(step); acc-=step; }
    ctx.clearRect(0,0,canvas.width,canvas.height);
    drawGrid();
    requestAnimationFrame(loop);
  }
  // Initialize piece bags and start loop
  resetBag(P1); resetBag(P2);
  requestAnimationFrame(loop);

  // Expose minimal setters for style/shake/timings so index.html controls can tweak them
  window.__mrp = {
    get(){
      return {
  landStyleL: LAND_STYLE_LEFT,
  landStyleR: LAND_STYLE_RIGHT,
  castleStyleP1: CASTLE_STYLE_P1,
  castleStyleP2: CASTLE_STYLE_P2,
        wallStyleP1: WALL_STYLE_P1,
        wallStyleP2: WALL_STYLE_P2,
        wallStyle: WALL_STYLE,
        shakeMag: SHAKE_WALL_HIT_MAG,
        shakeDur: SHAKE_WALL_HIT_DUR,
        phaseDur: {...PHASE_DUR},
        cannonReload: CANNON_RELOAD,
        fireCooldown: PLAYER_FIRE_COOLDOWN,
        cannonsPerRound: CANNONS_PER_ROUND
      };
    },
    set(kind, value){
  if (kind==='landL') LAND_STYLE_LEFT = value;
  else if (kind==='landR') LAND_STYLE_RIGHT = value;
  else if (kind==='castleP1') CASTLE_STYLE_P1 = value;
  else if (kind==='castleP2') CASTLE_STYLE_P2 = value;
      else if (kind==='p1') WALL_STYLE_P1 = value;
      else if (kind==='p2') WALL_STYLE_P2 = value;
      else if (kind==='wall') WALL_STYLE = value;
      else if (kind==='shakeMag') SHAKE_WALL_HIT_MAG = Math.max(0, value||0);
      else if (kind==='shakeDur') SHAKE_WALL_HIT_DUR = Math.max(0, value||0);
      else if (kind==='phaseDur') Object.assign(PHASE_DUR, value||{});
      else if (kind==='cannonReload') CANNON_RELOAD = Math.max(0, value||0);
      else if (kind==='fireCooldown') PLAYER_FIRE_COOLDOWN = Math.max(0, value||0);
      else if (kind==='cannonsPerRound') CANNONS_PER_ROUND = Math.max(0, Math.floor(value||0));
  else if (kind==='start') { GAME_RUNNING=true; GAME_PAUSED=false; startNewRound(true); }
  else if (kind==='pause') { GAME_PAUSED=true; }
  else if (kind==='resume'){ GAME_PAUSED=false; }
    }
  };
})();
