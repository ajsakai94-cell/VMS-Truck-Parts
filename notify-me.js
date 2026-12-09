// "Tell me when it's back in stock" box on sold-out part pages. Loaded on every part page (build.mjs);
// shows only when the part is sold out (products.json "available": false, or a live stock count of 0 from
// /api/stock). Saves the customer's mobile and/or email with /api/waitlist, which texts/emails them once
// when the part is back. Its own styles are inside this file so it needs no stylesheet change.
(function(){
var pid=document.body.dataset.part;if(!pid||!window.fetch)return;
var T=function(n,p){try{window.vmsTrack&&window.vmsTrack(n,p)}catch(e){}};
Promise.all([fetch("/products.json").then(function(r){return r.json()}),fetch("/api/stock",{cache:"no-store"}).then(function(r){return r.ok?r.json():null}).catch(function(){return null})]).then(function(res){
  var p=(res[0].products||[]).filter(function(x){return x.id===pid})[0];if(!p)return;
  var left=(res[1]&&res[1].stock)||{};
  if(p.available&&!(p.id in left&&left[p.id]<=0))return; // in stock: nothing to show
  var at=document.querySelector(".info .stock");if(!at)return;
  var css=document.createElement("style");
  css.textContent=".bis{margin:12px 0 14px;padding:14px;border:1px solid var(--line,#ddd);border-radius:12px;background:var(--card,#fff)}.bis h2{font-size:17px;margin:0 0 4px}.bis p{margin:0 0 10px;font-size:14px}"+
    ".bis form{display:grid;gap:8px}.bis input{font:inherit;width:100%;min-height:46px;padding:10px 12px;border:1px solid var(--line,#ccc);border-radius:10px;background:#fff;color:#16181b}"+
    ".bis button{min-height:48px;font-weight:700}.bis .hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}.bis .msg{font-size:14px;margin:8px 0 0}.bis .msg.err{color:var(--warn,#b3261e)}.bis .ok{font-weight:700}";
  document.head.appendChild(css);
  var box=document.createElement("section");box.className="bis";box.setAttribute("aria-labelledby","bisH");
  box.innerHTML='<h2 id="bisH">Get a text when it\'s back in stock</h2>'+
    '<p>Leave your mobile or email and we\'ll message you once, with a link to buy it, as soon as it\'s back. Nothing else.</p>'+
    '<form novalidate><label class="vh" for="bisM">Mobile</label><input id="bisM" name="mobile" type="tel" inputmode="tel" autocomplete="tel" placeholder="Mobile, e.g. 0412 345 678">'+
    '<label class="vh" for="bisE">Email</label><input id="bisE" name="email" type="email" autocomplete="email" placeholder="Email (optional if you gave a mobile)">'+
    '<div class="hp" aria-hidden="true"><input name="hp" tabindex="-1" autocomplete="off"></div>'+
    '<button class="primary" type="submit">Notify me</button></form><p class="msg" aria-live="polite"></p>';
  at.parentNode.insertBefore(box,at.nextSibling);
  T("back_in_stock_shown",{id:p.id});
  var f=box.querySelector("form"),msg=box.querySelector(".msg");
  try{var saved=JSON.parse(localStorage.getItem("vms-bis")||"{}");if(saved.m)f.mobile.value=saved.m;if(saved.e)f.email.value=saved.e}catch(e){}
  f.addEventListener("submit",function(e){
    e.preventDefault();
    var m=f.mobile.value.trim(),em=f.email.value.trim(),b=f.querySelector("button");
    if(!m&&!em){msg.className="msg err";msg.textContent="Enter your mobile or email.";return}
    b.disabled=true;b.textContent="Saving…";msg.className="msg";msg.textContent="";
    fetch("/api/waitlist",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:p.id,mobile:m,email:em,hp:f.hp.value})})
      .then(function(r){return r.json()}).then(function(j){
        if(j.error)throw new Error(j.error);
        try{localStorage.setItem("vms-bis",JSON.stringify({m:m,e:em}))}catch(x){}
        T("back_in_stock_signup",{id:p.id,name:p.name,mobile:!!m,email:!!em});
        box.innerHTML='<h2>You\'re on the list</h2><p class="ok">We\'ll '+(m?"text":"email")+' you as soon as the '+p.name.replace(/ to suit .*$/,"").replace(/[<>&]/g,"")+' is back in stock.</p><p>Need it sooner? Call or text <b><a href="tel:0481309893">0481 309 893</a></b> for a lead time.</p>';
      }).catch(function(err){
        msg.className="msg err";msg.textContent=err.message||"Couldn't save that. Call or text 0481 309 893.";
        b.disabled=false;b.textContent="Notify me";T("back_in_stock_error",{id:p.id,error:String(err.message||err).slice(0,120)});
      });
  });
}).catch(function(){});
})();
