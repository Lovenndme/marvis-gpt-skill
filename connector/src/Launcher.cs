using System;
using System.IO;
using System.Text;
using System.Diagnostics;
using System.Windows.Forms;
internal static class Launcher {
    [STAThread] static int Main(string[] args) {
        try {
            var root=AppDomain.CurrentDomain.BaseDirectory;
            var start=new ProcessStartInfo {
                FileName=Path.Combine(root,@"runtime\node.exe"),
                Arguments="--use-env-proxy \""+Path.Combine(root,@"app\bootstrap.cjs")+"\""+(Array.IndexOf(args,"--enable")>=0?" --enable":""),
                WorkingDirectory=root, UseShellExecute=false, CreateNoWindow=true,
                RedirectStandardError=true, StandardErrorEncoding=new UTF8Encoding(false)
            };
            using(var p=Process.Start(start)) {
                string detail=p.StandardError.ReadToEnd();p.WaitForExit();
                if(p.ExitCode==0)return 0;
                throw new InvalidOperationException(detail.Trim());
            }
        } catch(Exception e) {
            MessageBox.Show(String.IsNullOrEmpty(e.Message)?"请完整解压后重新打开。":e.Message,"Marvis 个人连接器",MessageBoxButtons.OK,MessageBoxIcon.Error);
            return 1;
        }
    }
}
