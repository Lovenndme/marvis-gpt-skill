using System;
using System.Security.Cryptography;
using System.Text;

internal static class Vault {
    public static int Main(string[] args) {
        if (args.Length != 1 || (args[0] != "protect" && args[0] != "unprotect")) return 2;
        try {
            byte[] data = Convert.FromBase64String(Console.In.ReadToEnd());
            byte[] purpose = Encoding.UTF8.GetBytes("MarvisGPTConnector:v1");
            byte[] result = args[0] == "protect"
                ? ProtectedData.Protect(data, purpose, DataProtectionScope.CurrentUser)
                : ProtectedData.Unprotect(data, purpose, DataProtectionScope.CurrentUser);
            Console.Out.Write(Convert.ToBase64String(result));
            Array.Clear(result, 0, result.Length);
            Array.Clear(data, 0, data.Length);
            return 0;
        } catch (Exception) {
            Console.Error.Write("Windows credential protection failed.");
            return 1;
        }
    }
}
