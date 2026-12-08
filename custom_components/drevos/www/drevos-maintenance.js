/* Drevos owner setup & maintenance — MIT License; see ../LICENSE. */
(() => {
  const FIELDS = {
    kammertemperatur:['Kammer Ist','Chamber actual'], kerntemperatur:['Kern Ist','Core actual'],
    kammertemperatur_soll:['Kammer Soll','Chamber target'],kerntemperatur_ziel:['Kernziel','Core target'],
    rauch_soll:['Rauchstärke','Smoke level'],timer_dauer:['Timerdauer','Timer duration'],
    timer_restzeit:['Restzeit','Remaining time'],timer_laufzeit:['Laufzeit','Elapsed time'],
    heizung_freigabe:['Heizungsfreigabe','Heating enabled'],rauch_freigabe:['Rauchfreigabe','Smoke enabled'],
    konvektion:['Konvektion','Convection'],luefter:['Lüfter','Fan'],timer_laeuft:['Timer läuft','Timer running'],
    automatik:['Automatik','Automatic mode'],fahrenheit:['Fahrenheit','Fahrenheit']
  };
  const text = (de,en,language) => language==='de'?de:en;
  class DrevosMaintenance extends HTMLElement {
    constructor() {
      super();this.attachShadow({mode:'open'});this._generation=0;this._statusEpoch=0;
      this._active=false;this._busy=false;this._polling=false;this._gateway='';this._gateways=[];
      this._status=null;this._snapshot=null;this._search=null;this._checks={};this._language='de';
      this.shadowRoot.innerHTML=`<style>
        :host{display:block;max-width:900px;margin:auto;color:var(--primary-text-color,#202124);font:16px system-ui;}
        *{box-sizing:border-box}[hidden]{display:none!important}h2{font-size:21px;margin:0 0 14px}h3{font-size:18px;margin:0 0 12px}
        section{border:1px solid var(--divider-color,#d7dbe0);border-radius:16px;padding:20px;margin:18px 0;background:var(--card-background-color,#fff)}
        p{line-height:1.55}.muted{color:var(--secondary-text-color,#54616e)}label{display:block;margin:10px 0;line-height:1.5}
        button,input,select{font:inherit;border:1px solid var(--divider-color,#aab3bc);border-radius:9px;padding:10px;min-height:44px;background:var(--card-background-color,#fff);color:inherit}
        button{cursor:pointer;margin:4px 6px 4px 0}button:disabled{opacity:.55;cursor:default}input,select{max-width:100%}input[type=checkbox]{min-height:20px;width:20px;vertical-align:middle}
        .primary{background:#087faf;color:white;border-color:#087faf}.stop{background:#b3261e;color:white;border-color:#b3261e}
        :focus-visible{outline:3px solid #18bff0;outline-offset:2px}.state{font-weight:700}.code{width:100%;font-family:ui-monospace,monospace;font-size:15px;overflow-wrap:anywhere}
        .comparison{display:grid;grid-template-columns:1.3fr .7fr 1fr;gap:8px;align-items:center;padding:10px 0;border-bottom:1px solid var(--divider-color,#ddd)}
        .comparison label{margin:0}.comparison input{grid-column:2/4;width:100%}.comparison output{overflow-wrap:anywhere}.status{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.55}
        @media(max-width:600px){section{padding:14px}.comparison{grid-template-columns:1fr 1fr}.comparison label{grid-column:1/3}.comparison input{grid-column:1/3}button{width:100%;margin-right:0}}
      </style>
      <h2 id="title"></h2><p id="admin" role="status"></p>
      <div id="content" hidden><label><span id="oven-label"></span> <select id="oven"></select></label>
      <p class="status" id="error" role="alert"></p><p id="update" class="muted" hidden></p>
      <section><h3 id="support-title"></h3><p id="support-help"></p>
        <p class="state" id="support-state" aria-live="polite"></p><p id="remaining" role="timer"></p>
        <div id="private" hidden><label id="code-label" for="code"></label><input id="code" class="code" readonly autocomplete="off" spellcheck="false"><button id="copy"></button></div>
        <label><input id="grant" type="checkbox"><span id="grant-label"></span></label>
        <button id="start" class="primary"></button><button id="stop" class="stop"></button><button id="refresh"></button>
        <p id="support-note" class="muted"></p>
      </section>
      <section><h3 id="compare-title"></h3><p id="compare-help"></p><button id="read" class="primary"></button>
        <p id="observed" class="muted"></p><div id="comparisons"></div><button id="save" hidden></button><p class="status" id="comparison-result" role="status"></p>
      </section>
      <section><h3 id="search-title"></h3><p id="search-help"></p>
        <label><span id="channel-label"></span> <select id="channel"><option value="chamber"></option><option value="core"></option></select></label>
        <label for="display" id="display-label"></label><input id="display" type="text" inputmode="decimal" maxlength="6" autocomplete="off" placeholder="17,5">
        <button id="sample" class="primary"></button><button id="reset-search"></button><p class="status" id="search-result" role="status"></p>
      </section></div>`;
      this.$('oven').addEventListener('change',()=>this.selectGateway(this.$('oven').value));
      this.$('grant').addEventListener('change',()=>this.controls());
      this.$('start').addEventListener('click',()=>this.start());
      this.$('stop').addEventListener('click',()=>this.stop());
      this.$('refresh').addEventListener('click',()=>this.refresh());
      this.$('copy').addEventListener('click',()=>this.copyCode());
      this.$('read').addEventListener('click',()=>this.readValues());
      this.$('save').addEventListener('click',()=>this.saveValues());
      this.$('sample').addEventListener('click',()=>this.sample());
      this.$('display').addEventListener('input',()=>this.controls());
      this.$('channel').addEventListener('change',()=>this.resetSearch());
      this.$('reset-search').addEventListener('click',()=>this.resetSearch());
      this._visibility=()=>{if(document.hidden)this.pause();else if(this._active)this.resume();};
      this.localize();
    }
    $(id){return this.shadowRoot.getElementById(id);}
    t(de,en){return text(de,en,this._language);}
    get authorized(){return this._hass?.user?.is_admin===true;}
    get usable(){return this.authorized&&this._active&&this.isConnected&&!document.hidden&&!!this._gateway;}
    set hass(value){
      this._hass=value;const language=value?.language?.startsWith('de')?'de':'en';
      if(language!==this._language){this._language=language;this.localize();}
      this.$('content').hidden=!this.authorized;
      this.$('admin').textContent=this.authorized?'':this.t('Nur für Home-Assistant-Administratoren verfügbar.','Available to Home Assistant administrators only.');
      if(!this.authorized){this.pause();this._snapshot=null;this._checks={};this._search=null;this.$('comparisons').replaceChildren();this.$('observed').textContent='';this.$('comparison-result').textContent='';this.$('search-result').textContent='';this.$('display').value='';}
      else if(this._active&&!this._timer)this.resume();
      this.controls();
    }
    set gateways(value){
      const clean=Array.isArray(value)?value.filter(g=>g&&typeof g.id==='string'&&g.id.length):[];
      if(JSON.stringify(clean)===JSON.stringify(this._gateways))return;
      this._gateways=clean;const selected=this._gateway;
      this.$('oven').replaceChildren();
      for(const gateway of clean){const option=document.createElement('option');option.value=gateway.id;option.textContent=gateway.name||'Drevos';this.$('oven').append(option);}
      if(clean.some(g=>g.id===selected)){this.$('oven').value=selected;}else this.selectGateway(clean[0]?.id||'');
    }
    set active(value){this._active=!!value;if(this._active)this.resume();else this.pause();}
    connectedCallback(){document.addEventListener('visibilitychange',this._visibility);if(this._active)this.resume();}
    disconnectedCallback(){document.removeEventListener('visibilitychange',this._visibility);this.pause();}
    pause(){
      this._generation++;this._statusEpoch++;clearInterval(this._timer);this._timer=null;this._busy=false;this._polling=false;this._stopping=false;this._pendingAction=null;
      this._status=null;this.$('code').value='';this.$('private').hidden=true;this.$('grant').checked=false;this.controls();
    }
    resume(){
      if(!this.usable||this._timer)return;this.refresh();
      this._timer=setInterval(()=>{this.tick();if(!this._busy&&!this._polling&&Date.now()-this._lastRefresh>5000)this.refresh();},1000);
    }
    selectGateway(id){
      this.pause();this._gateway=id;this.$('oven').value=id;this._snapshot=null;this._checks={};this._search=null;
      this.$('comparisons').replaceChildren();this.$('observed').textContent='';this.$('comparison-result').textContent='';
      this.$('search-result').textContent='';this.$('display').value='';this.$('error').textContent='';this.$('update').hidden=true;
      if(this._active)this.resume();this.controls();
    }
    localize(){
      const labels={title:['Einrichtung & Wartung','Setup & maintenance'],'oven-label':['Drevos-Ofen','Drevos oven'],
        'support-title':['Fernwartung','Remote maintenance'],
        'support-help':['Nur bei Bedarf freigeben. Der private Code erlaubt vollständiges Lesen und Schreiben auf dem Pi mit Systemrechten, ohne erneute Bestätigung einzelner Reparaturen.','Enable only when needed. The private code grants full read/write system access to the Pi without a new confirmation for individual repairs.'],
        'grant-label':[' Ich erlaube diesen Vollzugriff für 15 Minuten und teile den Code nur mit einer vertrauten Person.',' I allow this full access for 15 minutes and share the code only with a trusted person.'],
        start:['Vollzugriff für 15 Minuten freigeben','Grant full access for 15 minutes'],stop:['Fernwartung jetzt beenden','End maintenance now'],refresh:['Status aktualisieren','Refresh status'],copy:['Code kopieren','Copy code'],
        'code-label':['Privater Wartungscode','Private support code'],
        'support-note':['Die Zeit läuft ab Freigabe. App und HA verwenden dieselbe Sitzung. Sie läuft beim Verlassen dieser Seite weiter und endet spätestens nach Ablauf; laufende Wartungsbefehle werden dann abgebrochen. Bereits vorgenommene Änderungen bleiben bestehen.','The countdown starts when granted. The app and HA share the same session. Leaving this page does not end it; expiry cancels running maintenance commands. Completed changes remain.'],
        'compare-title':['Werte mit dem Display vergleichen','Compare readings with the display'],
        'compare-help':['Alle 15 unterstützten Werte ablesen, jeden Vergleich markieren und Abweichungen eintragen. Der Bericht bleibt privat auf dem Pi. Dadurch wird keine Ofenbedienung freigegeben.','Read all 15 supported values, mark each comparison and enter any differences. The report stays private on the Pi. This does not enable oven controls.'],
        read:['Werte jetzt ablesen','Read values now'],save:['Prüfbericht auf dem Pi speichern','Save comparison on the Pi'],
        'search-title':['Temperaturadresse finden','Find temperature address'],
        'search-help':['Nur D300–D319 lesen. Heizung, Rauch, Timer und Automatik aus lassen. Tatsächliche Displaywerte bei mindestens drei unterschiedlichen Temperaturen (insgesamt mindestens 0,5 °C Abstand) vergleichen. Nur ein eindeutiger Verlauf wird als Leseadresse übernommen. Bei doppelten Treffern bleibt die Zuordnung unverändert. Schreibadressen und Bedienfreigabe werden nicht verändert.','Read D300–D319 only. Leave heat, smoke, timer and automatic mode off. Compare actual display values at three or more different temperatures spanning at least 0.5 °C. Only a unique matching history is adopted as a read address. Duplicate matches retain the mapping. Write addresses and control permissions are unchanged.'],
        'channel-label':['Fühler','Probe'],'display-label':['Tatsächliche Displaytemperatur in °C','Actual display temperature in °C'],
        sample:['Displaywert vergleichen','Compare display value'],'reset-search':['Neue Suche beginnen','Start new search'],
        update:['Für diese Funktionen den Pi auf Gateway 0.2.0 oder neuer aktualisieren: siehe Installationsanleitung im Info-Bereich.','Update the Pi to gateway 0.2.0 or newer for these features; see the installation guide in Info.']};
      for(const [id,pair] of Object.entries(labels))this.$(id).textContent=this.t(...pair);
      const options=this.$('channel').options;options[0].textContent=this.t('Kammer','Chamber');options[1].textContent=this.t('Kern','Core');
      this.tick();
    }
    controls(){
      const blocked=!this.usable||this._busy||this._stopping;const available=this._status?.available===true;
      this.$('oven').disabled=this._busy;this.$('grant').disabled=blocked||!!this._status?.active;
      this.$('start').disabled=blocked||!available||!!this._status?.active||!this.$('grant').checked;
      this.$('stop').disabled=!this.usable||this._stopping||this._pendingAction==='start'||!this._status?.active;this.$('refresh').disabled=blocked;
      this.$('read').disabled=blocked||!available;this.$('sample').disabled=blocked||!available||!this.validDisplay();
      this.$('channel').disabled=blocked;this.$('display').disabled=blocked;this.$('reset-search').disabled=blocked;
      const fresh=this._snapshot&&Date.now()/1000-this._snapshot.observedAt<300;
      this.$('save').hidden=!this._snapshot;this.$('save').disabled=blocked||!available||!fresh||Object.keys(this._checks).length!==15;
      this.$('copy').disabled=blocked||!this.$('code').value;
      this.shadowRoot.querySelectorAll('[data-comparison]').forEach(node=>{node.disabled=blocked;});
    }
    validDisplay(){const value=this.$('display').value.trim().replace(',','.').replace('−','-');return /^-?\d{1,3}(?:\.\d)?$/.test(value)&&Number(value)>=-100&&Number(value)<=250;}
    async request(payload){
      if(!this.usable)throw {code:'unauthorized'};
      return this._hass.callWS({type:'drevos/maintenance',gateway_id:this._gateway,payload});
    }
    error(error){
      this.$('update').hidden=error?.code!=='pi_update_required';
      const messages={unauthorized:['Administratorzugriff erforderlich.','Administrator access required.'],not_ready:['Ofenverbindung in HA noch nicht geladen.','Oven connection is not loaded in HA.'],
        busy:['Schnittstelle belegt. Es wurde nichts automatisch wiederholt.','Gateway busy. Nothing was retried automatically.'],
        pi_update_required:['Pi-Update erforderlich.','Pi update required.']};
      this.$('error').textContent=this.t(...(messages[error?.code]||['Anfrage nicht bestätigt. Status aktualisieren und Werte prüfen, bevor du die Aktion wiederholst.','Request was not confirmed. Refresh status and check values before repeating the action.']));
    }
    async refresh(){
      if(!this.usable||this._busy||this._polling)return;const generation=this._generation,epoch=++this._statusEpoch;this._polling=true;
      try{const value=await this.request({action:'status'});if(generation===this._generation&&epoch===this._statusEpoch){this._status=value;this.$('error').textContent='';this.$('update').hidden=true;this.tick();}}
      catch(error){if(generation===this._generation&&epoch===this._statusEpoch){this._status=null;this.$('code').value='';this.$('private').hidden=true;this.error(error);this.tick();}}
      finally{if(generation===this._generation){this._polling=false;this._lastRefresh=Date.now();this.controls();}}
    }
    async act(payload,apply){
      if(!this.usable||this._busy||this._stopping)return;const generation=this._generation;this._statusEpoch++;this._busy=true;this._pendingAction=payload.action;this.$('error').textContent='';this.controls();
      try{const value=await this.request(payload);if(generation!==this._generation)return;
        if(payload.action==='start'||payload.action==='stop'){this._status=value;this.tick();}
        await apply?.(value);return value;
      }catch(error){if(generation===this._generation){this._status=null;this.$('code').value='';this.$('private').hidden=true;this.error(error);}}
      finally{if(generation===this._generation){this._busy=false;this._pendingAction=null;this.controls();}}
    }
    start(){if(this.$('start').disabled)return;return this.act({action:'start',grant:'full-system-access',duration:900},()=>{this.$('grant').checked=false;});}
    async stop(){
      if(this.$('stop').disabled)return;const generation=this._generation;this._stopping=true;this._statusEpoch++;this.controls();
      try{const value=await this.request({action:'stop'});if(generation===this._generation){this._status=value;this.$('grant').checked=false;this.tick();}}
      catch(error){if(generation===this._generation){this._status=null;this.error(error);this.tick();}}
      finally{if(generation===this._generation){this._stopping=false;this.controls();}}
    }
    tick(){
      const status=this._status;const remaining=status?.active?Math.max(0,Math.ceil(status.expiresAt-Date.now()/1000)):0;
      const active=!!status?.active&&remaining>0;
      this.$('support-state').textContent=!status?this.t('Status unbekannt','Status unknown'):active?(status.connected?this.t('Wartender verbunden','Supporter connected'):this.t('Wartung freigegeben','Maintenance enabled')):this.t('Fernwartung ausgeschaltet','Remote maintenance off');
      this.$('remaining').textContent=active?this.t('Verbleibend: ','Remaining: ')+Math.floor(remaining/60)+':'+String(remaining%60).padStart(2,'0'):'';
      this.$('private').hidden=!active||!status?.code;this.$('code').value=active?(status.code||''):'';
      if(status?.active&&!active){this._status={...status,active:false,code:null};}
      if(this._snapshot&&Date.now()/1000-this._snapshot.observedAt>=300)this.$('observed').textContent=this.t('Vergleich abgelaufen. Werte erneut ablesen, bevor du den Bericht speicherst.','Comparison expired. Read fresh values before saving the report.');
      this.controls();
    }
    async copyCode(){
      const code=this.$('code').value;if(!code)return;
      try{await navigator.clipboard.writeText(code);}catch{this.$('code').focus();this.$('code').select();}
    }
    readValues(){return this.act({action:'verification-read'},value=>{
      if(value.available!==true)throw {code:'request_failed'};this._snapshot=value;this._checks={};this.$('comparison-result').textContent='';this.renderComparisons(value);
    });}
    renderComparisons(snapshot){
      const host=this.$('comparisons');host.replaceChildren();
      this.$('observed').textContent=this.t('Abgelesen: ','Read at: ')+new Date(snapshot.observedAt*1000).toLocaleString(this._language);
      for(const [field,names] of Object.entries(FIELDS)){
        const row=document.createElement('div');row.className='comparison';const label=document.createElement('label');label.htmlFor='check-'+field;label.textContent=this.t(...names);
        const output=document.createElement('output'),value=snapshot.values[field];output.textContent=typeof value==='boolean'?this.t(value?'Ein':'Aus',value?'On':'Off'):String(value??'—');
        const select=document.createElement('select');select.id='check-'+field;select.dataset.comparison='';
        for(const [id,de,en] of [['','Bitte wählen','Choose'],['correct','Stimmt','Correct'],['different','Weicht ab','Different'],['unknown','Nicht prüfbar','Not checkable']]){const option=document.createElement('option');option.value=id;option.textContent=this.t(de,en);select.append(option);}
        const display=document.createElement('input');display.dataset.comparison='';display.maxLength=64;display.hidden=true;display.setAttribute('aria-label',this.t(...names)+this.t(' – tatsächlicher Displaywert',' – actual display value'));
        select.addEventListener('change',()=>{display.hidden=select.value!=='different';if(select.value)this._checks[field]={status:select.value,display:display.value};else delete this._checks[field];this.controls();});
        display.addEventListener('input',()=>{if(this._checks[field])this._checks[field].display=display.value;});
        row.append(label,output,select,display);host.append(row);
      }
    }
    saveValues(){if(this.$('save').disabled)return;return this.act({action:'verification-save',snapshot:this._snapshot.id,checks:this._checks},value=>{
      if(value.saved!==true)throw {code:'request_failed'};this.$('comparison-result').textContent=this.t('Prüfbericht privat auf dem Pi gespeichert. Bedienfreigabe unverändert.','Comparison saved privately on the Pi. Control permission unchanged.');
    });}
    resetSearch(){this._search=null;this.$('search-result').textContent='';this.$('display').value='';this.controls();}
    async sample(){
      if(this.$('sample').disabled)return;
      if(!this._search){const started=await this.act({action:'search-start',channel:this.$('channel').value});if(!started)return;this._search=started.search;}
      return this.act({action:'search-sample',search:this._search,display:this.$('display').value,adopt:true},value=>{
        const candidates=Array.isArray(value.candidates)?value.candidates.map(n=>'D'+n).join(', '):'';
        let message=this.t('Vergleiche: ','Comparisons: ')+value.comparisons+'\n'+this.t('Kandidaten: ','Candidates: ')+(candidates||this.t('kein Treffer','no match'));
        if(value.adopted){message+='\n'+this.t('Bestätigte Zuordnung auf dem Pi gespeichert. Temperaturen erneut am Display prüfen.','Confirmed mapping saved on the Pi. Compare temperatures with the display again.');this._search=null;}
        else if(value.adoptError==='oven_not_idle')message+='\n'+this.t('Übernahme erst bei ruhendem Ofen möglich.','Adoption requires an idle oven.');
        else if(value.adoptError==='channel_conflict')message+='\n'+this.t('Adresskonflikt: auch den anderen Fühler unabhängig prüfen.','Address conflict: independently verify the other probe too.');
        else if(value.varied&&value.candidates?.length>1)message+='\n'+this.t('Mehrdeutige Zuordnung; keine Änderung.','Ambiguous mapping; no change.');
        else message+='\n'+this.t('Fühlertemperatur verändern und neuen Displaywert vergleichen.','Change probe temperature and compare a new display value.');
        this.$('search-result').textContent=message;this.$('display').value='';
      });
    }
  }
  if(!customElements.get('drevos-maintenance'))customElements.define('drevos-maintenance',DrevosMaintenance);
})();
