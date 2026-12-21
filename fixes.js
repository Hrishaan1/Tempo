// Progressive enhancements hook. Day navigation is handled in app.js.

/* Jelly scroll: the content leans a little in the scroll direction and springs
 * back when the scroll slows or reverses. Only transform is animated. */
(function(){
  var root=document.documentElement;
  var shell=document.querySelector('.app-shell');
  var motion=window.matchMedia?window.matchMedia('(prefers-reduced-motion: reduce)'):null;
  if(!window.requestAnimationFrame||!root)return;

  /* Tune here: strength of the lean, spring stiffness, and spring damping. */
  var MAX_SHIFT=5.5;      // px of vertical shift at full lean
  var SKEW_PER_PX=0.08;   // deg of skewY per px of shift
  var VELOCITY_GAIN=1.5;  // px of lean per px/ms of scroll speed
  var SPRING=210;         // spring stiffness (higher snaps back faster)
  var DAMPING=19;         // spring damping (higher wobbles less)

  var enabled=!(motion&&motion.matches);
  var raf=0,lastFrame=0,lastEvent=0,smoothV=0;
  var pos=0,vel=0,target=0;
  var winY=window.pageYOffset||0,shellY=shell?shell.scrollTop:0;

  function isBlocked(){
    return !enabled||!!document.querySelector('.sheet.active');
  }

  function write(active){
    root.style.setProperty('--jelly-y',(active?pos:0).toFixed(2)+'px');
    root.style.setProperty('--jelly-skew',(active?pos*SKEW_PER_PX:0).toFixed(3)+'deg');
    root.classList.toggle('jelly-active',!!active);
  }

  function tick(ts){
    var dt=lastFrame?Math.min(0.032,(ts-lastFrame)/1000):0.016;
    lastFrame=ts;
    target*=Math.exp(-dt*8);
    vel+=(target-pos)*SPRING*dt;
    vel*=Math.exp(-DAMPING*dt);
    pos+=vel*dt;
    if(Math.abs(target)<0.05&&Math.abs(pos)<0.05&&Math.abs(vel)<0.05){
      pos=0;vel=0;target=0;smoothV=0;lastEvent=0;lastFrame=0;raf=0;
      write(false);
      return;
    }
    write(true);
    raf=requestAnimationFrame(tick);
  }

  function kick(){
    if(!raf){lastFrame=0;raf=requestAnimationFrame(tick);}
  }

  function push(dy){
    if(!enabled)return;
    var now=performance.now();
    var dt=lastEvent&&now-lastEvent<120?Math.max(8,now-lastEvent):16;
    lastEvent=now;
    smoothV=smoothV*0.5+(dy/dt)*0.5;
    target=Math.max(-MAX_SHIFT,Math.min(MAX_SHIFT,smoothV*VELOCITY_GAIN));
    kick();
  }

  function onWindowScroll(){
    var y=window.pageYOffset||0,dy=y-winY;
    winY=y;
    if(!dy||isBlocked())return;
    push(dy);
  }

  function onShellScroll(){
    if(!shell)return;
    var y=shell.scrollTop,dy=y-shellY;
    shellY=y;
    if(!dy||isBlocked())return;
    push(dy);
  }

  function reset(){
    if(raf){cancelAnimationFrame(raf);raf=0;}
    pos=0;vel=0;target=0;smoothV=0;lastEvent=0;lastFrame=0;
    write(false);
  }

  window.addEventListener('scroll',onWindowScroll,{passive:true});
  if(shell)shell.addEventListener('scroll',onShellScroll,{passive:true});
  window.addEventListener('resize',function(){
    winY=window.pageYOffset||0;
    if(shell)shellY=shell.scrollTop;
    reset();
  },{passive:true});
  if(motion){
    var onMotion=function(){
      enabled=!motion.matches;
      reset();
      if(enabled){winY=window.pageYOffset||0;if(shell)shellY=shell.scrollTop;}
    };
    if(motion.addEventListener)motion.addEventListener('change',onMotion);
    else if(motion.addListener)motion.addListener(onMotion);
  }
})();
