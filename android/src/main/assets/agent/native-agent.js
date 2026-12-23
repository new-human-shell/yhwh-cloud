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
    examples:[
      {ask:'Use a forest theme with larger note text and make the agent button show two lines.',
        tool:{title:'Forest desk',place:'home',options:{theme:'forest',accent:'#bbdc91',editorSize:22},
          ui:[{target:'agent',title:'Forest tools',subtitle:'Open workshop',size:19,subtitleSize:13,
               color:'#c3eba2',background:'#253f31',radius:8,borderWidth:1,borderColor:'#749772'}],blocks:[]}},
      {ask:'Add a shortcut to open search above New note on Welcome.',tool:{title:'Search shortcut',place:'home',
        ui:[{target:'extra1',title:'Find a note',icon:'⌕',action:'search',order:35,color:'#b5dadb'}],blocks:[]}},
      {ask:'Track daily writing sessions in a local counter.',tool:{title:'Writing sessions',place:'home',blocks:[
        {type:'stepper',key:'sessions',label:'Sessions finished',start:0},
        {type:'number',key:'goal',label:'Target sessions',start:4},
        {type:'meter',label:'Progress',expr:'sessions',max:'goal'},
        {type:'button',label:'New day',set:{sessions:0}},
        {type:'button',label:'Return to the editor',action:'done',args:{}}
      ]}}
    ]
  });
})();
