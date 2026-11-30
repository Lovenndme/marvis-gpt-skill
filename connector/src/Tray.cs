using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

internal sealed class Tray : ApplicationContext {
    [DllImport("user32.dll")] private static extern bool DestroyIcon(IntPtr handle);
    readonly NotifyIcon icon;
    readonly ContextMenuStrip menu = new ContextMenuStrip();
    readonly Control channel = new Control();
    readonly Icon picture;
    bool exiting;
    static void Send(string command) { Console.Out.WriteLine(command); Console.Out.Flush(); }
    static Icon MakeIcon() {
        using (var b = new Bitmap(32,32)) using (var g = Graphics.FromImage(b)) {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            using(var p=new SolidBrush(Color.FromArgb(30,56,82))) g.FillEllipse(p,0,0,32,32);
            using(var pen = new Pen(Color.White,3.0f)) {
                pen.LineJoin=LineJoin.Round;
                g.DrawLines(pen,new[]{new Point(7,23),new Point(7,10),new Point(16,18),new Point(25,10),new Point(25,23)});
            }
            IntPtr h=b.GetHicon();
            try { using(var temp=Icon.FromHandle(h)) return (Icon)temp.Clone(); }
            finally { DestroyIcon(h); }
        }
    }
    Tray(bool smoke) {
        picture=MakeIcon();
        var open=menu.Items.Add("打开连接器",null,delegate{Send("open");});
        menu.Items.Add(new ToolStripSeparator());
        var quit=menu.Items.Add("退出连接器",null,delegate{Send("quit");});
        icon=new NotifyIcon{Icon=picture,Text="Marvis GPT 连接器",ContextMenuStrip=menu,Visible=!smoke};
        icon.DoubleClick+=delegate{Send("open");};
        var handle=channel.Handle;
        Send("ready");
        if(smoke) {
            channel.BeginInvoke((Action)delegate{open.PerformClick();quit.PerformClick();ExitThread();});
        } else {
            var reader=new Thread(delegate(){
                try { while(Console.In.ReadLine()!=null) {} } catch {}
                try {channel.BeginInvoke((Action)ExitThread);} catch(InvalidOperationException){}
            });reader.IsBackground=true;reader.Start();
        }
    }
    protected override void ExitThreadCore(){
        if(exiting)return;exiting=true;icon.Visible=false;icon.Dispose();menu.Dispose();picture.Dispose();channel.Dispose();base.ExitThreadCore();
    }
    [STAThread] public static void Main(string[] args) {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new Tray(Array.IndexOf(args,"--self-test")>=0));
    }
}
