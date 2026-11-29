(function(){
  var smallScreen = matchMedia('(max-width:760px), (max-height:480px) and (pointer:coarse)');
  var reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  /* ===== 星空粒子 ===== */
  var cv = document.getElementById('stars'), ctx = cv.getContext('2d');
  var W, H, pts = [];
  function resize(){
    W = cv.width = cv.offsetWidth; H = cv.height = cv.offsetHeight;
    pts = [];
    for(var i=0;i<90;i++){
      pts.push({x:Math.random()*W, y:Math.random()*H, r:Math.random()*1.6+.4, s:Math.random()*.35+.08, o:Math.random()*.6+.25, tw:Math.random()*6.28});
    }
  }
  function draw(t){
    ctx.clearRect(0,0,W,H);
    for(var i=0;i<pts.length;i++){
      var p = pts[i];
      p.y -= p.s; if(p.y < -4){ p.y = H+4; p.x = Math.random()*W; }
      var a = p.o * (0.6 + 0.4*Math.sin(t/900 + p.tw));
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.283);
      ctx.fillStyle = 'rgba(157,184,255,' + a.toFixed(3) + ')'; ctx.fill();
    }
    requestAnimationFrame(draw);
  }
  if(ctx && !smallScreen.matches && !reducedMotion.matches){
    resize(); window.addEventListener('resize', resize); requestAnimationFrame(draw);
  }

  /* ===== 活动状态 ===== */
  var end = null;
  var campaignClosed = false;
  var googleBtn = document.getElementById('googleBtn');

  function updateCount(value){
    if(!Number.isInteger(value)) return;
    ['reservedNum','resCount'].forEach(function(id){
      document.getElementById(id).textContent = value.toLocaleString('zh-CN');
    });
  }

  function pad(n){ return String(n).padStart(2, '0'); }
  function tick(){
    if(!end) return;
    var remaining = Math.max(0, end - Date.now());
    var day = Math.floor(remaining / 864e5);
    var h = pad(Math.floor(remaining % 864e5 / 36e5));
    var m = pad(Math.floor(remaining % 36e5 / 6e4));
    var s = pad(Math.floor(remaining % 6e4 / 1e3));
    ['cd','ch','cm','cs'].forEach(function(id, i){
      document.getElementById(id).textContent = [pad(day), h, m, s][i];
    });
    var time = remaining ? day + '天 ' + h + ':' + m + ':' + s : '活动已结束';
    document.getElementById('topClock').textContent = time;
    document.getElementById('sbClock').textContent = time;
    if(!remaining) closeRegistration();
  }

  function closeRegistration(label){
    if(campaignClosed) return;
    campaignClosed = true;
    document.querySelectorAll('[data-open-modal]').forEach(function(button){
      button.disabled = true;
      button.textContent = label || '预约已结束';
    });
    googleBtn.disabled = true;
    document.getElementById('submitBtn').disabled = true;
  }

  async function refreshCampaign(){
    try {
      var response = await fetch('/api/campaign');
      if(!response.ok) return;
      var data = await response.json();
      updateCount(data.total);
      end = Date.parse(data.endAt);
      if(data.closed) closeRegistration();
      if(data.saleAt){
        document.getElementById('saleStart').textContent = new Intl.DateTimeFormat('zh-CN', {
          dateStyle:'long', timeStyle:'short', timeZone:'Asia/Hong_Kong'
        }).format(new Date(data.saleAt)) + '（香港时间）';
      }
      googleBtn.hidden = !data.googleEnabled || campaignClosed;
      document.getElementById('googleDivider').hidden = googleBtn.hidden;
      tick();
    } catch {
      // The reservation form can retry independently.
    }
  }
  setInterval(tick, 1000);

  /* ===== 盲盒开箱 ===== */
  var PERIODS = [
    { label:'30 分钟', note:'体验档' },
    { label:'1 天',   note:'24 小时' },
    { label:'3 个月', note:'≈ 90 天' },
    { label:'1 年',   note:'≈ 365 天' }
  ];
  function pick(weights){
    var total = weights.reduce(function(a,b){ return a+b; }, 0);
    var r = Math.random() * total, acc = 0;
    for(var i=0;i<PERIODS.length;i++){ acc += weights[i]; if(r < acc) return PERIODS[i]; }
    return PERIODS[PERIODS.length-1];
  }
  var gift = document.getElementById('gift');
  var revealEl = document.getElementById('reveal');
  var valEl = document.getElementById('revealVal');
  var drawBtn = document.getElementById('drawBtn');
  var busy = false;
  if(gift && drawBtn){
    function openBox(){
      if(busy) return;
      busy = true;
      var p = pick([0.5, 1, 3, 4]);
      revealEl.classList.remove('show');
      drawBtn.disabled = true;
      drawBtn.textContent = '开启中…';
      gift.classList.add('shake');
      setTimeout(function(){ gift.classList.remove('shake'); gift.classList.add('open'); }, 480);
      setTimeout(function(){
        valEl.innerHTML = p.label + ' <em>· ' + p.note + '</em>';
        revealEl.classList.add('show');
      }, 860);
      setTimeout(function(){
        drawBtn.disabled = false;
        drawBtn.textContent = '再开一盒（试玩）';
        busy = false;
      }, 1500);
    }
    drawBtn.addEventListener('click', function(){
      if(gift.classList.contains('open') && !busy){
        gift.classList.remove('open');
        revealEl.classList.remove('show');
        setTimeout(openBox, 300);
      } else { openBox(); }
    });
  }

  /* ===== 预约弹窗 ===== */
  var modal = document.getElementById('modal');
  var mForm = document.getElementById('mForm');
  var mSuccess = document.getElementById('mSuccess');
  var emailInput = document.getElementById('emailInput');
  var emailErr = document.getElementById('emailErr');
  var submitBtn = document.getElementById('submitBtn');
  var successDetail = document.getElementById('successDetail');
  var modalCard = modal.querySelector('.modal-card');
  var submitting = false;
  var lastFocus = null;
  var lockedScroll = null;

  function fitModalToViewport(){
    var viewport = window.visualViewport;
    if(!viewport || !smallScreen.matches || !modal.classList.contains('on')) return;
    modal.style.setProperty('--modal-viewport-height', viewport.height + 'px');
    modal.style.setProperty('--modal-viewport-top', viewport.offsetTop + 'px');
  }
  if(window.visualViewport){
    window.visualViewport.addEventListener('resize', fitModalToViewport);
    window.visualViewport.addEventListener('scroll', fitModalToViewport);
  }

  function openModal(trigger){
    lastFocus = trigger || document.activeElement;
    mForm.hidden = false; mSuccess.hidden = true; mSuccess.classList.remove('on');
    emailErr.textContent = ''; emailInput.classList.remove('bad');
    submitBtn.disabled = submitting || campaignClosed;
    submitBtn.textContent = submitting ? '提交中…' : '免费预约 →';
    if(campaignClosed) emailErr.textContent = '预约已结束。';
    if(smallScreen.matches){
      lockedScroll = window.scrollY;
      document.body.style.setProperty('--modal-page-offset', -lockedScroll + 'px');
    }
    document.body.classList.add('modal-open');
    modal.classList.add('on'); modal.setAttribute('aria-hidden','false');
    modalCard.scrollTop = 0;
    fitModalToViewport();
    var focusTarget = smallScreen.matches ? modalCard : emailInput;
    focusTarget.focus({ preventScroll:true });
    if(document.activeElement !== focusTarget){
      requestAnimationFrame(function(){
        if(modal.classList.contains('on') && !modalCard.contains(document.activeElement)){
          focusTarget.focus({ preventScroll:true });
        }
      });
    }
  }
  function closeModal(){
    modal.classList.remove('on'); modal.setAttribute('aria-hidden','true');
    document.body.classList.remove('modal-open');
    if(lockedScroll !== null){
      document.body.style.removeProperty('--modal-page-offset');
      window.scrollTo({ top:lockedScroll, behavior:'instant' });
      lockedScroll = null;
    }
    if(lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll:true });
    onScroll();
  }
  document.querySelectorAll('[data-open-modal]').forEach(function(el){
    el.addEventListener('click', function(e){ e.preventDefault(); openModal(el); });
  });
  document.querySelectorAll('[data-close-modal]').forEach(function(el){
    el.addEventListener('click', closeModal);
  });
  document.addEventListener('keydown', function(e){
    if(!modal.classList.contains('on')) return;
    if(e.key === 'Escape') closeModal();
    if(e.key !== 'Tab') return;
    var active = Array.from(modal.querySelectorAll('button,input,a[href]')).filter(function(el){
      return !el.disabled && el.getClientRects().length > 0;
    });
    var first = active[0], last = active.at(-1);
    if(e.shiftKey && (document.activeElement === first || document.activeElement === modalCard)){
      e.preventDefault();
      last.focus();
    } else if(!e.shiftKey && document.activeElement === last){
      e.preventDefault();
      first.focus();
    }
  });

  function success(email){
    mForm.hidden = true;
    successDetail.textContent = email ? '通知邮箱：' + email : '请留意 Google 账户邮箱的活动通知。';
    mSuccess.hidden = false;
    mSuccess.classList.add('on');
    modalCard.scrollTop = 0;
    mSuccess.querySelector('button').focus({ preventScroll:true });
  }

  document.getElementById('reserveForm').addEventListener('submit', async function(e){
    e.preventDefault();
    if(submitting || campaignClosed) return;
    var email = emailInput.value.trim();
    if(!email || !emailInput.validity.valid){
      emailInput.classList.add('bad');
      emailErr.textContent = '请填写有效的邮箱地址';
      emailInput.focus();
      return;
    }
    emailInput.classList.remove('bad');
    emailErr.textContent = '';
    submitting = submitBtn.disabled = true;
    submitBtn.textContent = '提交中…';
    try {
      var response = await fetch('/api/registrations', {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({email:email})
      });
      var data = await response.json();
      if(response.ok){
        if(modal.classList.contains('on')) success(email);
        updateCount(data.total);
      } else if(data.error === 'closed'){
        closeRegistration();
        emailErr.textContent = '预约已结束。';
      } else if(data.error === 'invalid_email'){
        emailErr.textContent = '请填写有效的邮箱地址';
        emailInput.classList.add('bad');
      } else if(data.error === 'rate_limit'){
        emailErr.textContent = '提交较频繁，请稍后再试。';
      } else {
        emailErr.textContent = '预约暂时无法提交，请稍后再试。';
      }
    } catch {
      emailErr.textContent = '网络连接失败，请重试。';
    } finally {
      submitting = false;
      submitBtn.disabled = campaignClosed;
      submitBtn.textContent = '免费预约 →';
    }
  });

  googleBtn.addEventListener('click', async function(){
    googleBtn.disabled = true;
    emailErr.textContent = '';
    try {
      var response = await fetch('/auth/google/start', {method:'POST'});
      if(!response.ok) throw new Error('Google authorization unavailable');
      location.assign((await response.json()).url);
    } catch {
      googleBtn.disabled = campaignClosed;
      emailErr.textContent = '暂时无法连接 Google，请重试或填写邮箱预约。';
    }
  });
  window.addEventListener('pageshow', function(event){
    if(event.persisted){
      googleBtn.disabled = campaignClosed;
      refreshCampaign();
    }
  });

  var outcome = new URLSearchParams(location.search).get('reservation');
  if(location.protocol !== 'https:' && !['localhost','127.0.0.1'].includes(location.hostname)){
    closeRegistration('活动预览');
    outcome = null;
  }
  async function showGoogleResult(){
    history.replaceState(null, '', location.pathname);
    openModal();
    try {
      var response = await fetch('/api/reservation-result');
      var data = await response.json();
      if(data.result === 'success') return success();
      if(data.result === 'closed'){
        closeRegistration();
        emailErr.textContent = '预约已结束。';
        return;
      }
    } catch {
      // The user can retry with either reservation method.
    }
    emailErr.textContent = 'Google 预约未完成，请重试或填写邮箱预约。';
  }
  if(outcome === 'google') showGoogleResult();
  refreshCampaign();

  /* ===== 圣诞飘雪 ===== */
  var snowBox = document.getElementById('snow');
  if(snowBox && !reducedMotion.matches){
    var flakes = smallScreen.matches ? 9 : 22;
    for(var i=0;i<flakes;i++){
      var f = document.createElement('i');
      var size = 2 + Math.random()*3.5;
      f.style.width = size + 'px'; f.style.height = size + 'px';
      f.style.left = (Math.random()*100).toFixed(1) + '%';
      f.style.animationDuration = (4 + Math.random()*5).toFixed(1) + 's';
      f.style.animationDelay = (-Math.random()*6).toFixed(1) + 's';
      f.style.opacity = (0.25 + Math.random()*0.5).toFixed(2);
      snowBox.appendChild(f);
    }
  }

  /* ===== 分享链接 ===== */
  var shareBtn = document.getElementById('shareBtn');
  var shareTxt = document.getElementById('shareTxt');
  if(shareBtn){
    shareBtn.addEventListener('click', function(){
      var url = new URL('/?ref=share', location.origin).href;
      function done(){
        shareBtn.classList.add('copied');
        shareTxt.textContent = '链接已复制，快去分享吧';
        setTimeout(function(){
          shareBtn.classList.remove('copied');
          shareTxt.textContent = '分享链接';
        }, 2400);
      }
      if(navigator.clipboard && navigator.clipboard.writeText){
        navigator.clipboard.writeText(url).then(done).catch(function(){ fallback(); });
      } else { fallback(); }
      function fallback(){
        var ta = document.createElement('textarea');
        ta.value = url; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        try{ document.execCommand('copy'); }catch(e){}
        ta.remove(); done();
      }
    });
  }

  /* ===== 吸底条 ===== */
  var stickybar = document.getElementById('stickybar');
  var reserveSec = document.getElementById('reserve');
  var heroCta = document.querySelector('.hero-cta');
  function onScroll(){
    if(modal.classList.contains('on')) return;
    var y = window.pageYOffset || document.documentElement.scrollTop;
    var pastCta = smallScreen.matches ? heroCta.getBoundingClientRect().bottom <= 0 : y > 480;
    var nearBottom = reserveSec.getBoundingClientRect().top < window.innerHeight * 0.94;
    var show = pastCta && !nearBottom && !campaignClosed;
    stickybar.classList.toggle('show', show);
    stickybar.inert = !show;
  }
  window.addEventListener('scroll', onScroll, { passive:true });
  window.addEventListener('resize', onScroll, { passive:true });
  onScroll();
})();
