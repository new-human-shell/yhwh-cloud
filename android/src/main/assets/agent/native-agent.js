(() => {
  'use strict';
  const host = window.SettingsHost;
  Workshop.setup({
    name:host.name(),
    places:{home:'My tools'},
    metrics:{screenWidth:'Screen width in dp',screenHeight:'Screen height in dp',hour:'Local hour',day:'Day of month'},
    read:()=>({screenWidth:innerWidth,screenHeight:innerHeight,hour:new Date().getHours(),day:new Date().getDate()}),
    options:{theme:['forest','ocean','plum','black'],accent:'color',editorSize:{min:12,max:32},
      articleWidth:{min:340,max:1280},showArt:[true,false],showToolbar:[true,false],spellcheck:[true,false]},
    apply:options=>host.apply(JSON.stringify(options)),
    actions:{done:{label:'Return to the editor',run:()=>host.close()}},

  });
})();
