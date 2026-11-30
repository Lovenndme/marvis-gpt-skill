// JavaScript for Automation. Run by macOS /usr/bin/osascript, using the system AppKit.
ObjC.import('Cocoa');
ObjC.bindFunction('getppid', ['int', []]);
var menu, item, target, clock, owner, application;
function send(value) {
  $.NSFileHandle.fileHandleWithStandardOutput.writeData($(value+'\n').dataUsingEncoding($.NSUTF8StringEncoding));
}
ObjC.registerSubclass({
  name:'MarvisLocalMenuTarget', superclass:'NSObject',
  methods:{
    'showMenu:':{types:['void',['id']],implementation:function(sender){
      menu.popUpMenuPositioningItemAtLocationInView(null,$.NSMakePoint(0,-3),sender);
    }},
    'openPanel:':{types:['void',['id']],implementation:function(){send('open');}},
    'quitConnector:':{types:['void',['id']],implementation:function(){send('quit');}},
    'checkParent:':{types:['void',['id']],implementation:function(){if($.getppid()!==owner)application.terminate(null);}}
  }
});
function run(args) {
  owner=Number(args[0]);application=$.NSApplication.sharedApplication;
  application.setActivationPolicy($.NSApplicationActivationPolicyAccessory);
  application.finishLaunching;
  target=$.MarvisLocalMenuTarget.alloc.init;
  menu=$.NSMenu.alloc.initWithTitle('Marvis GPT');
  var open=$.NSMenuItem.alloc.initWithTitleActionKeyEquivalent('打开连接器','openPanel:','');
  var quit=$.NSMenuItem.alloc.initWithTitleActionKeyEquivalent('退出连接器','quitConnector:','');
  open.setTarget(target);quit.setTarget(target);menu.addItem(open);menu.addItem($.NSMenuItem.separatorItem);menu.addItem(quit);
  item=$.NSStatusBar.systemStatusBar.statusItemWithLength(-1);
  var button=item.button;button.setTitle('M·GPT');button.setToolTip('Marvis GPT 连接器');
  button.setTarget(target);button.setAction('showMenu:');button.sendActionOn((1<<2)|(1<<4)); // left/right mouse up
  clock=$.NSTimer.scheduledTimerWithTimeIntervalTargetSelectorUserInfoRepeats(2,target,'checkParent:',null,true);
  send('ready');application.run;
}
