(() => {
  "use strict";
  const cfg=window.SITE_CONFIG||{};
  const $=(s)=>document.querySelector(s);
  const get=(val)=>String(val??"").trim();
  let toastTimer;
  function toast(message){
    const node=$("#toast");
    node.textContent=message;node.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer=setTimeout(()=>node.classList.remove("show"),2600);
  }
  const doenerButton = $("#claim-doener");
  if (doenerButton) {
    const celebration = document.createElement("div");
    celebration.className = "doener-celebration";
    celebration.setAttribute("role", "status");
    celebration.setAttribute("aria-live", "polite");
    celebration.setAttribute("aria-atomic", "true");
    document.body.append(celebration);

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const colors = ["#ffcf56", "#ff735d", "#ac79ff", "#64e8ca", "#fff3c4"];
    let celebrationTimer;

    const dialog = $("#doener-name-dialog");
    const form = $("#doener-name-form");
    const nameInput = $("#doener-name");
    const scoreList = $("#doener-scores");
    const boardStatus = $("#doener-board-status");
    const moreScores = $("#doener-more");
    const dayFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", dateStyle: "short" });
    const tiers = [[100, "MYTHISCH"], [90, "LEGENDÄR"], [70, "EPISCH"], [40, "KNUSPRIG"], [1, "SOLIDE"]];
    let browserId;
    let name;
    let ownRoll;
    let boardDay;
    let serverEntries = [];
    let nextCursor;
    let boardRequest = 0;
    let rolling = false;

    async function readResult(options, url = "/api/doener") {
      const response = await fetch(url, options);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      return data;
    }

    function renderBoard() {
      const mine = ownRoll?.day === boardDay ? ownRoll.entry : null;
      const entries = new Map(serverEntries.map(entry => [entry.id, entry]));
      if (mine && !nextCursor) entries.set(mine.id, mine);
      const standings = [...entries.values()].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
      let rank = 0;
      const rows = standings.map((entry, index) => {
        if (entry.score !== standings[index - 1]?.score) rank = index + 1;
        const row = document.createElement("li");
        const position = document.createElement("span");
        const label = document.createElement("span");
        const score = document.createElement("strong");
        position.textContent = "#" + rank;
        label.textContent = entry.name;
        score.textContent = entry.score + " / 100";
        if (entry.id === mine?.id) row.classList.add("is-mine");
        row.append(position, label, score);
        return row;
      });
      scoreList.replaceChildren(...rows);
      boardStatus.textContent = rows.length || nextCursor ? "" : "Heute wurde noch kein Döner gewürfelt.";
      if (moreScores) moreScores.hidden = !nextCursor;
    }

    async function loadBoard(cursor) {
      const requestNumber = ++boardRequest;
      const query = cursor ? "?" + new URLSearchParams({ day: boardDay, cursor }) : "";
      if (moreScores) moreScores.disabled = true;
      try {
        const page = await readResult(undefined, "/api/doener" + query);
        if (requestNumber !== boardRequest || (boardDay && page.day < boardDay)) return;
        serverEntries = cursor && page.day === boardDay ? [...serverEntries, ...page.entries] : page.entries;
        boardDay = page.day;
        nextCursor = page.nextCursor;
        renderBoard();
      } catch {
        if (requestNumber === boardRequest) {
          boardStatus.textContent = cursor ? "Weitere Plätze konnten nicht geladen werden." : "Rangliste konnte gerade nicht geladen werden.";
        }
      } finally {
        if (moreScores && requestNumber === boardRequest) moreScores.disabled = false;
      }
    }

    try { name = localStorage.getItem("pasch-doener-name"); } catch { /* Visitors can still read the board. */ }

    function getBrowserId() {
      if (browserId) return browserId;
      try { browserId = localStorage.getItem("pasch-doener-id"); } catch { /* Keep the ID in memory if needed. */ }
      if (!browserId) {
        browserId = crypto.randomUUID();
        try { localStorage.setItem("pasch-doener-id", browserId); } catch { /* Keep the ID in memory if needed. */ }
      }
      return browserId;
    }

    async function roll() {
      if (rolling) return;
      if (ownRoll?.day === dayFormat.format(new Date())) {
        celebrate(ownRoll.entry.score);
        return;
      }

      rolling = true;
      doenerButton.disabled = true;
      try {
        ownRoll = await readResult({
          method: "POST",
          headers: { "x-doener-id": getBrowserId(), "x-doener-name": name }
        });
        if (boardDay !== ownRoll.day) {
          boardDay = ownRoll.day;
          serverEntries = [];
          nextCursor = undefined;
        }
        renderBoard();
        celebrate(ownRoll.entry.score);
        void loadBoard();
        window.dispatchEvent(new CustomEvent("doener:roll", { detail: ownRoll }));
      } catch {
        toast("Döner-Wertung gerade nicht verfügbar. Versuch es nochmal.");
      } finally {
        rolling = false;
        doenerButton.disabled = false;
      }
    }

    doenerButton.addEventListener("click", () => {
      if (name) void roll();
      else dialog.showModal();
    });

    form.addEventListener("submit", event => {
      event.preventDefault();
      name = nameInput.value;
      try { localStorage.setItem("pasch-doener-name", name); } catch { /* Session name remains usable. */ }
      dialog.close();
      void roll();
    });
    $("#doener-name-cancel").addEventListener("click", () => dialog.close());

    moreScores?.addEventListener("click", () => void loadBoard(nextCursor));
    void loadBoard();

    function celebrate(score) {
      const tier = tiers.find(([minimum]) => score >= minimum)[1];
      const mythic = score === 100;
      const confettiCount = mythic ? 72 : 36;
      clearTimeout(celebrationTimer);
      celebration.innerHTML = `
        <div class="doener-stage${mythic ? " is-mythic" : ""}">
          <div class="doener-rays" aria-hidden="true"></div>
          <div class="doener-prize">
            <span class="doener-kebab" aria-hidden="true">🥙</span>
            <strong>${tier}<br>${score} / 100</strong>
            <span>${mythic ? "Döner des Schicksals" : "Krassheit deines Döners"}</span>
          </div>
        </div>`;

      if (!reducedMotion.matches) {
        const stage = celebration.firstElementChild;
        for (let index = 0; index < confettiCount; index++) {
          const confetti = document.createElement("i");
          confetti.className = "doener-confetti";
          confetti.setAttribute("aria-hidden", "true");
          confetti.style.color = colors[index % colors.length];
          stage.append(confetti);

          const angle = (index / confettiCount) * 2 * Math.PI;
          const distance = Math.min(window.innerWidth, window.innerHeight) * (0.32 + Math.random() * 0.32);
          const x = Math.cos(angle) * distance;
          const y = Math.sin(angle) * distance;
          confetti.animate([
            { transform: "translate(0, 0) rotate(0deg) scale(0)", opacity: 0 },
            { transform: `translate(${x * 0.7}px, ${y * 0.85}px) rotate(180deg)`, opacity: 1, offset: 0.3 },
            { transform: `translate(${x}px, ${y + 130}px) rotate(540deg) scale(.5)`, opacity: 0 }
          ], { duration: 1250 + Math.random() * 650, delay: 250 + (index % 3) * 95, fill: "both" });
        }
      }

      celebrationTimer = setTimeout(() => {
        celebration.replaceChildren();
      }, 3200);
    }
  }
  const year=$("#year");if(year) year.textContent=new Date().getFullYear();
  const server=get(cfg.serverAddress);
  const copy=$("#copy-ip"),ipLabel=$("#ip-label");
  if(server){
    copy.disabled=false;ipLabel.textContent=server;
    copy.addEventListener("click",async()=>{
      try{await navigator.clipboard.writeText(server);toast("Server-IP kopiert");}
      catch(e){toast("Server-IP: "+server);}
    });
  }
  const discord=get(cfg.discordUrl);
  document.querySelectorAll("[data-discord]").forEach(link=>{
    if(/^https:\/\/(discord\.gg|discord\.com\/invite)\//i.test(discord)){
      link.href=discord;link.setAttribute("target","_blank");link.setAttribute("rel","noopener noreferrer");
      link.removeAttribute("aria-disabled");
    }else{
      link.removeAttribute("href");link.setAttribute("aria-disabled","true");
      link.addEventListener("click",e=>e.preventDefault());
    }
  });
  // Aufklappbares Menü: Klick außerhalb, Escape und Navigation schließen es.
  const menuButton=$("#menu-toggle"),menu=$("#site-menu");
  if(menuButton&&menu){
    const closeMenu=()=>{
      menu.hidden=true;
      menuButton.setAttribute("aria-expanded","false");
      menuButton.setAttribute("aria-label","Navigationsmenü öffnen");
    };
    menuButton.addEventListener("click",()=>{
      const willOpen=menu.hidden;
      menu.hidden=!willOpen;
      menuButton.setAttribute("aria-expanded",String(willOpen));
      menuButton.setAttribute("aria-label",willOpen?"Navigationsmenü schließen":"Navigationsmenü öffnen");
    });
    menu.querySelectorAll("a").forEach(a=>a.addEventListener("click",closeMenu));
    document.addEventListener("click",e=>{
      if(!menu.hidden&&!menu.contains(e.target)&&!menuButton.contains(e.target))closeMenu();
    });
    document.addEventListener("keydown",e=>{
      if(e.key==="Escape"&&!menu.hidden){closeMenu();menuButton.focus();}
    });
  }

  // FitnaCraft-inspired member showcase: real Minecraft skin renders, subtle online badges.
  const status=$("#server-status"),players=$("#server-players"),dot=$("#server-dot");
  const memberList=$("#members-list"),onlineList=$("#online-list");
  const staticRoster=(Array.isArray(cfg.players)?cfg.players:[]).filter(p=>{
    if(!p||typeof p!=="object")return false;
    const name=get(p.name),user=get(p.username);
    return Boolean(user)||(Boolean(name)&&!/^Spieler\s*0?\d+$/i.test(name));
  });
  let roster=staticRoster.slice();
  const onlineKnown=new Set();
  const syncedOnline=new Set();
  let syncFresh=false;
  const cardStatusNodes=new Map();
  let hasFullOnlineList=false;
  let serverAvailability="unknown";

  function makeEl(tag,cls,content){
    const e=document.createElement(tag);
    if(cls)e.className=cls;
    if(content!==undefined)e.textContent=String(content);
    return e;
  }


  const profileDialog=$("#player-profile");
  let activeProfile=null, profileOpener=null;
  $("#profile-close")?.addEventListener("click",()=>profileDialog.close());
  profileDialog?.addEventListener("click",e=>{if(e.target===profileDialog)profileDialog.close()});
  profileDialog?.addEventListener("close",()=>{
    activeProfile=null;
    if(profileOpener?.isConnected)profileOpener.focus();
    profileOpener=null;
  });
  function setProfileSkin(username,name){
    const img=$("#profile-image"),fallback=$("#profile-fallback");
    img.onerror=null;
    img.hidden=false;fallback.hidden=true;
    const showFallback=()=>{
      img.hidden=true;fallback.hidden=false;fallback.textContent=name.charAt(0).toUpperCase();
    };
    if(!/^[A-Za-z0-9_]{3,16}$/.test(username)){showFallback();return;}
    let triedBackup=false;
    img.onerror=()=>{
      if(!triedBackup){triedBackup=true;img.src="https://mc-heads.net/player/"+encodeURIComponent(username)+"/480"}
      else showFallback();
    };
    img.src="https://skinrender.dev/render/"+encodeURIComponent(username)+"/body?size=480";
  }
  function updateProfileStatus(){
    if(!activeProfile)return;
    const user=get(activeProfile.username),name=get(activeProfile.name)||user;
    const card=cardStatusNodes.get(user.toLowerCase()||name.toLowerCase());
    const klass=card?.presence.className||"";
    const state=klass.includes("is-online")?"online":klass.includes("is-offline")?"offline":"unknown";
    $("#profile-status").className="profile-status is-"+state;
    $("#profile-status-text").textContent=state==="online"?"Online":state==="offline"?"Offline":"Status unbekannt";
  }
  function openProfile(person,trigger){
    if(!profileDialog)return;
    activeProfile=person;profileOpener=trigger;
    const name=get(person.name)||get(person.username),username=get(person.username);
    $("#profile-name").textContent=name;
    $("#profile-role").textContent=get(person.role)||"Mitglied";
    $("#profile-username").textContent=username||"Nicht hinterlegt";
    for(const key of ["joined","base"]){
      const value=get(person[key]);
      $("#profile-"+key+"-row").hidden=!value;
      $("#profile-"+key).textContent=value;
    }
    const description=get(person.description);
    $("#profile-about").textContent=description;
    $("#profile-about").hidden=!description;
    setProfileSkin(username,name);
    updateProfileStatus();
    if(!profileDialog.open)profileDialog.showModal();
    document.dispatchEvent(new CustomEvent("5erpasch:profile-open",{detail:{username}}));
  }

  function renderRoster(){
    if(!memberList)return;
    memberList.replaceChildren();
    cardStatusNodes.clear();
    if(!roster.length){
      memberList.append(makeEl("p","empty-copy","Die ersten Spieler werden noch eingetragen."));
      return;
    }

    roster.forEach((person,index)=>{
      const username=get(person.username);
      const name=get(person.name)||username;
      const role=get(person.role);
      const validUser=/^[A-Za-z0-9_]{3,16}$/.test(username);
      const card=makeEl("article","player-showcase-card");
      card.setAttribute("role","listitem");
      card.style.setProperty("--card-index",String(index));

      const stage=makeEl("div","player-character-stage");
      const orb=makeEl("span","player-character-orb");
      orb.setAttribute("aria-hidden","true");
      const character=makeEl("div","player-character");
      if(validUser){
        const img=makeEl("img","player-character-image");
        img.src="https://skinrender.dev/render/"+encodeURIComponent(username)+"/body?size=480";
        img.alt="Minecraft-Charakter von "+name;
        img.loading="lazy";
        img.decoding="async";
        let fallbackUsed=false;
        img.addEventListener("error",()=>{
          if(!fallbackUsed){
            fallbackUsed=true;
            img.src="https://mc-heads.net/player/"+encodeURIComponent(username)+"/480";
          }else{
            img.remove();
            character.append(makeEl("span","player-character-fallback",name.slice(0,1).toUpperCase()));
          }
        });
        character.append(img);
      }else{
        character.append(makeEl("span","player-character-fallback",name.slice(0,1).toUpperCase()));
      }
      stage.append(orb,character);

      const details=makeEl("div","player-card-info");
      const label=makeEl("div","player-card-identity");
      label.append(makeEl("h3","player-name",name));
      const roleLabel=makeEl("p","player-role",role||"Mitglied");
      label.append(roleLabel);
      const presence=makeEl("div","player-presence is-unknown");
      const light=makeEl("span","presence-light");
      light.setAttribute("aria-hidden","true");
      const state=makeEl("span","presence-text","Wird geprüft …");
      presence.append(light,state);
      details.append(label,presence);
      const trigger=makeEl("button","player-card-open");
      trigger.type="button";
      trigger.setAttribute("aria-haspopup","dialog");
      trigger.setAttribute("aria-label","Profil von "+name+" öffnen");
      trigger.append(stage,details);
      trigger.addEventListener("click",()=>openProfile(person,trigger));
      card.append(trigger);
      memberList.append(card);
      cardStatusNodes.set(username.toLowerCase()||name.toLowerCase(),{presence,state,name,username});
    });
    updateCardStatuses();
  }

  function updateCardStatuses(){
    for(const [key,entry] of cardStatusNodes){
      const names=[key,entry.name.toLowerCase()].filter(Boolean);
      const activeNames=syncFresh?syncedOnline:onlineKnown;
      const isOnline=names.some(n=>activeNames.has(n));
      const certainty=syncFresh||serverAvailability==="offline"||hasFullOnlineList;
      const next=isOnline?"online":certainty?"offline":"unknown";
      entry.presence.className="player-presence is-"+next;
      entry.state.textContent=next==="online"?"Online":next==="offline"?"Offline":"Status unbekannt";
      entry.presence.setAttribute("aria-label",entry.name+": "+entry.state.textContent);
    }
    if(activeProfile)updateProfileStatus();
  }

  function renderOnline(message,listed,total){
    if(syncFresh){
      listed=[...syncedOnline].map(name=>({name}));
      total=listed.length;
      message="Gerade ist niemand online.";
    }
    if(!onlineList)return;
    onlineList.replaceChildren();
    $("#online-count").textContent=typeof total==="number"?String(total):"–";
    if(listed.length){
      listed.forEach(person=>{
        const label=makeEl("span","live-player-tag");
        const light=makeEl("span","presence-light");
        light.setAttribute("aria-hidden","true");
        label.append(light,makeEl("span","",person.name));
        onlineList.append(label);
      });
      if(typeof total==="number"&&total>listed.length){
        onlineList.append(makeEl("span","live-empty","+"+(total-listed.length)+" weitere online · Namen nicht verfügbar"));
      }
    }else{
      onlineList.append(makeEl("span","live-empty",message));
    }
  }

  // Live roster from our authenticated Paper -> Cloudflare sync.
  // Missing bindings or network errors never remove the manual fallback members.
  async function refreshSyncedPlayers(){
    try {
      const response=await fetch("/api/players",{cache:"no-store"});
      if(!response.ok)return;
      const data=await response.json();
      if(!data.enabled||!Array.isArray(data.players))return;
      const merged=new Map();
      for(const person of staticRoster){
        const user=get(person.username||person.name);
        if(user)merged.set(user.toLowerCase(),person);
      }
      for(const entry of data.players){
        const username=get(entry?.username);
        if(!/^[A-Za-z0-9_]{3,16}$/.test(username))continue;
        const key=username.toLowerCase();
        if(!merged.has(key))merged.set(key,{name:username,username,role:"Spieler"});
      }
      const next=[...merged.values()];
      if(JSON.stringify(roster)!==JSON.stringify(next)){
        roster=next;
        renderRoster();
      }
      syncFresh=Boolean(data.fresh && Array.isArray(data.online));
      syncedOnline.clear();
      if(syncFresh){
        data.online.forEach(name=>{
          const username=get(name);
          if(/^[A-Za-z0-9_]{3,16}$/.test(username))syncedOnline.add(username.toLowerCase());
        });
        renderOnline("",[],syncedOnline.size);
      }
      updateCardStatuses();
    }catch(_){ /* Public status API and configured members remain usable. */ }
  }

  renderRoster();
  refreshSyncedPlayers();
  setInterval(refreshSyncedPlayers,60000);
  if(server){
    status.textContent="Verbindung wird geprüft";
    renderOnline("Live-Daten werden geladen …",[],null);
    async function checkStatus(){
      try{
        const ed=cfg.edition==="bedrock"?"bedrock":"java";
        const res=await fetch("https://api.mcstatus.io/v2/status/"+ed+"/"+encodeURIComponent(server),{cache:"no-store"});
        if(!res.ok)throw new Error("Status nicht verfügbar");
        const data=await res.json();
        if(data.online){
          serverAvailability="online";
          status.textContent="Server online";
          dot.className="status-dot online";
          const count=Number.isFinite(data.players?.online)?data.players.online:null;
          players.textContent=count===null?"Onlinezahl unbekannt":count+" online";
          const list=Array.isArray(data.players?.list)?data.players.list:[];
          const seen=new Set();
          const entries=list.map(p=>({
            name:get(typeof p==="string"?p:p?.name_clean||p?.name_raw||p?.name)
          })).filter(p=>{
            if(!p.name||seen.has(p.name.toLowerCase()))return false;
            seen.add(p.name.toLowerCase());return true;
          });
          onlineKnown.clear();
          entries.forEach(p=>onlineKnown.add(p.name.toLowerCase()));
          hasFullOnlineList=count===0||(count!==null&&entries.length>=count);
          renderOnline(count===0?"Gerade ist niemand online.":"Der Server überträgt derzeit keine Spielernamen.",entries,count);
        }else{
          serverAvailability="offline";
          hasFullOnlineList=true;
          onlineKnown.clear();
          status.textContent="Server offline";
          dot.className="status-dot offline";
          players.textContent="0 online";
          renderOnline("Im Moment ist niemand online.",[],0);
        }
      }catch(e){
        serverAvailability="unknown";
        hasFullOnlineList=false;
        onlineKnown.clear();
        status.textContent="Status nicht verfügbar";
        dot.className="status-dot";
        players.textContent="– online";
        renderOnline("Live-Status ist derzeit nicht erreichbar.",[],null);
      }
      updateCardStatuses();
    }
    checkStatus();
    setInterval(checkStatus,60000);
  }else{
    status.textContent="Server-IP noch nicht eingetragen";
    players.textContent="– online";
    renderOnline("Live-Status wird nach Einrichtung der IP angezeigt.",[],null);
  }


  const chronicleRoot=$("#chronicle-list");
  if(chronicleRoot){
    const entries=(Array.isArray(cfg.chronicle)?cfg.chronicle:[])
      .filter(event=>event&&event.demo!==true&&get(event.title))
      .slice(0,12);
    if(entries.length){
      chronicleRoot.replaceChildren();
      for(const event of entries){
        const article=makeEl("article","chronicle-entry");
        const marker=makeEl("span","chronicle-marker");
        marker.setAttribute("aria-hidden","true");
        const time=makeEl("time","chronicle-date");
        const date=get(event.date);
        if(/^\d{4}-\d{2}-\d{2}$/.test(date)){
          const parsed=new Date(date+"T12:00:00");
          if(!isNaN(parsed.getTime())){
            time.dateTime=date;
            time.textContent=parsed.toLocaleDateString("de-DE",{day:"numeric",month:"long",year:"numeric"});
          }
        }
        if(!time.textContent)time.textContent=get(event.dateLabel)||"Ohne Datum";
        const copy=makeEl("div","chronicle-body");
        copy.append(makeEl("h3","",get(event.title)));
        const desc=get(event.description);
        if(desc)copy.append(makeEl("p","",desc));
        article.append(marker,time,copy);
        chronicleRoot.append(article);
      }
    }
  }

  // Show real projects only. The starter project's example projects remain in config.js
  // for editing but will not be presented as if they were real.
  const projects=(Array.isArray(cfg.projects)?cfg.projects:[]).filter(p=>!p.demo).slice(0,4);
  const proot=$("#projects-list");
  if(projects.length){
    proot.replaceChildren();$("#project-count").textContent=projects.length+" Projekte";
    projects.forEach(p=>{
      const row=document.createElement("div");row.className="item-row";
      const body=document.createElement("div"),title=document.createElement("h4"),sub=document.createElement("p"),meta=document.createElement("span");
      title.textContent=p.title||"Projekt";sub.textContent=p.status==="fertig"?"Abgeschlossen":"Im Bau";
      meta.className="item-meta";meta.textContent=Math.max(0,Math.min(100,Number(p.progress)||0))+" %";
      body.append(title,sub);row.append(body,meta);proot.append(row);
    });
  }
  // Default milestone list is sample content, so do not display fabricated progress.
  const sample=["Die erste Nacht","Das Nether betreten","Den Enderdrachen besiegen","Unser erstes Großprojekt","Alle Biome erkunden"];
  const allMs=Array.isArray(cfg.milestones)?cfg.milestones:[];
  const isSample=allMs.length===sample.length&&allMs.every((m,i)=>m.title===sample[i]);
  const milestones=isSample?[]:allMs.slice(0,4);
  const mroot=$("#milestones-list");
  if(milestones.length){
    mroot.replaceChildren();
    const total=allMs.length,done=allMs.filter(m=>m.done).length;
    $("#progress-count").textContent=done+" / "+total;
    milestones.forEach(m=>{
      const row=document.createElement("div");row.className="item-row";
      const title=document.createElement("h4");title.textContent=m.title||"Meilenstein";
      const mark=document.createElement("span");mark.className="item-meta";mark.textContent=m.done?"Erreicht":"Offen";
      row.append(title,mark);mroot.append(row);
    });
  }
  const mapUrl=get(cfg.bluemapUrl);
  try{
    if(mapUrl){
      const url=new URL(mapUrl);
      if(url.protocol==="https:"){
        $("#map-area").hidden=false;$("#map-link").href=url.href;
      }
    }
  }catch(e){}
  const image=$(".hero-image");
  image.addEventListener("error",()=>{
    if(!image.src.endsWith("/assets/hero-minecraft.svg")) image.src="assets/hero-minecraft.svg";
  });
})();