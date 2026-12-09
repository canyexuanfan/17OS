using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Security.Principal;
using System.Text;
using System.Threading;
using Microsoft.Win32;

// Shortcut paths are resolved by Windows for the current user. The setup
// transaction supplies the checked Program Root and serializes commits.
internal static class DesktopSetupShortcuts
{
    internal const string Description = "17 OS";
    internal const string BrandProductName = "十七°OS";
    internal const string AppUserModelId = "Shiqi.17OS";
    internal const string LegacyProductDirectory = "17 Desktop";
    private const int PathCapacity = 32768;
    private const uint RawPath = 4;
    private const int LegacyMenu = 4;
    private const string Registration = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\Shiqi17OS";
    private const string MuiCacheKeyPath = @"Software\Classes\Local Settings\Software\Microsoft\Windows\Shell\MuiCache";
    private const string ChoiceName = "ShortcutChoices";

    internal enum State { Missing, Owned, Legacy, Foreign }

    internal static int InstallationCommand(string root, string[] args)
    {
        string verb = args[0];
        var makingChanges = verb == "shortcut-apply";
        int choices = 0;
        if (!makingChanges && args.Length != 2 || makingChanges &&
            (args.Length != 4 || args[2].Length != 1 || args[2][0] < '0' || args[2][0] > '3' ||
             (args[3] != "upgrade" && args[3] != "initial")))
            return 10;
        if (makingChanges) choices = args[2][0] - '0';
        using (var user = WindowsIdentity.GetCurrent())
        using (var mutex = new Mutex(false, @"Global\ShiqiDesktopShortcuts-" + user.User.Value))
        {
            bool entered;
            try { entered = mutex.WaitOne(0); }
            catch (AbandonedMutexException) { entered = true; }
            if (!entered) { Console.Error.WriteLine("Another installer is updating the shortcuts."); return 11; }
            try { return RunRegisteredCommand(root, verb, choices, makingChanges && args[3] == "initial"); }
            finally { mutex.ReleaseMutex(); }
        }
    }

    // The NSIS caller reads the two option bits from the process exit code.
    private const int ShortcutPlanExitBase = 32;

    private static int RunRegisteredCommand(string root, string verb, int choices, bool initial)
    {
        using (var user = RegistryKey.OpenBaseKey(RegistryHive.CurrentUser, RegistryView.Registry64))
        using (var registration = user.OpenSubKey(Registration, verb == "shortcut-apply"))
        {
            var registered = registration == null ? null : registration.GetValue("InstallLocation") as string;
            bool matches = String.Equals(registered, root, StringComparison.OrdinalIgnoreCase);
            if (!matches)
            {
                if (verb == "shortcut-plan" && String.IsNullOrEmpty(registered)) return ShortcutPlanExitBase + 2;
                if (verb == "shortcut-remove") return 0;
                Console.Error.WriteLine("Windows has not registered this program location.");
                return 15;
            }

            var saved = registration.GetValue(ChoiceName);
            if (saved != null && (!(saved is int) || (int)saved < 0 || (int)saved > 7))
                throw new IOException("The saved Windows shortcut choices could not be read.");
            bool allowLegacy = !initial && (saved == null || ((int)saved & LegacyMenu) != 0);
            if (verb == "shortcut-plan" && saved != null)
                return ShortcutPlanExitBase + ((int)saved & 3);

            bool legacyRoot = String.Equals(Path.GetFileName(root), LegacyProductDirectory, StringComparison.OrdinalIgnoreCase);
            string desktop = Resolve(true, legacyRoot);
            string menu = Resolve(false, legacyRoot);
            string executable = Path.Combine(root, "17OS.exe");
            State menuState = Read(menu, executable, allowLegacy);
            if (verb == "shortcut-plan")
            {
                State desktopState = Read(desktop, executable, false);
                int desktopSelected = desktopState == State.Owned || desktopState == State.Legacy ? 1 : 0;
                int menuSelected = menuState == State.Owned || menuState == State.Legacy ? 2 : 0;
                return ShortcutPlanExitBase + (desktopSelected | menuSelected);
            }
            ApplyChoices(desktop, menu, executable, choices, allowLegacy);
            if (verb == "shortcut-apply")
            {
                registration.SetValue(ChoiceName, choices | ((choices & 2) != 0 && menuState == State.Legacy ? LegacyMenu : 0),
                    RegistryValueKind.DWord);
                RefreshShellBranding(root, true);
            }
            else if (verb == "shortcut-remove")
            {
                ClearShellBrandingCache(root);
            }
            return 0;
        }
    }

    internal static string Resolve(bool desktop, bool legacy = false)
    {
        string name = legacy ? LegacyProductDirectory : Description;
        string linkName = name + ".lnk";
        var folder = desktop ? Environment.SpecialFolder.DesktopDirectory : Environment.SpecialFolder.Programs;
        string known = Environment.GetFolderPath(folder, Environment.SpecialFolderOption.DoNotVerify);
        if (String.IsNullOrEmpty(known) || !Path.IsPathRooted(known))
            throw new IOException("Windows could not resolve the shortcut folder for the current user.");
        if (desktop) return Path.Combine(known, linkName);
        string group = Path.Combine(known, name);
        var attributes = GetAttributes(group);
        if (attributes.HasValue &&
            (attributes.Value & (FileAttributes.Directory | FileAttributes.ReparsePoint)) != FileAttributes.Directory)
            throw new IOException("The Start menu shortcut folder is occupied by another item.");
        return Path.Combine(group, linkName);
    }

    internal static string ProductIcon(string executable)
    {
        return Path.Combine(Path.GetDirectoryName(executable), "runtime", "resources", "app", "host", "assets", "desktop-mark.ico");
    }

    internal static string LegacyProductIcon(string executable)
    {
        return Path.Combine(Path.GetDirectoryName(executable), "resources", "app", "dist", "main", "desktop-mark.ico");
    }

    internal static State Read(string path, string executable, bool allowLegacy)
    {
        var attributes = GetAttributes(path);
        if (!attributes.HasValue) return State.Missing;
        if ((attributes.Value & (FileAttributes.Directory | FileAttributes.ReparsePoint)) != 0 ||
            new FileInfo(path).Length > 64 * 1024)
            return State.Foreign;

        var link = (IShellLink)new ShellLink();
        try
        {
            ((IPersistFile)link).Load(path, 0);
            var target = new StringBuilder(PathCapacity);
            var arguments = new StringBuilder(PathCapacity);
            var description = new StringBuilder(1024);
            link.GetPath(target, target.Capacity, IntPtr.Zero, RawPath);
            link.GetArguments(arguments, arguments.Capacity);
            link.GetDescription(description, description.Capacity);
            if (arguments.Length != 0 ||
                !String.Equals(target.ToString(), executable, StringComparison.OrdinalIgnoreCase))
                return State.Foreign;
            if (description.ToString() == Description ||
                description.ToString() == LegacyProductDirectory)
            {
                var workingDirectory = new StringBuilder(PathCapacity);
                var icon = new StringBuilder(PathCapacity);
                int iconIndex;
                link.GetWorkingDirectory(workingDirectory, workingDirectory.Capacity);
                link.GetIconLocation(icon, icon.Capacity, out iconIndex);
                if (iconIndex != 0 ||
                    !String.Equals(workingDirectory.ToString(), Path.GetDirectoryName(executable), StringComparison.OrdinalIgnoreCase))
                    return State.Foreign;
                if (String.Equals(icon.ToString(), ProductIcon(executable), StringComparison.OrdinalIgnoreCase))
                    return State.Owned;
                return (String.Equals(icon.ToString(), executable, StringComparison.OrdinalIgnoreCase) ||
                        String.Equals(icon.ToString(), LegacyProductIcon(executable), StringComparison.OrdinalIgnoreCase))
                    ? State.Legacy : State.Foreign;
            }
            return allowLegacy && description.Length == 0 ? State.Legacy : State.Foreign;
        }
        catch (COMException)
        {
            return State.Foreign;
        }
        finally { Marshal.FinalReleaseComObject(link); }
    }

    internal static void Apply(string path, string executable, bool wanted, bool allowLegacy)
    {
        State current = Read(path, executable, allowLegacy);
        if (!wanted)
        {
            if (current == State.Owned || current == State.Legacy) File.Delete(path);
            return;
        }
        if (current == State.Foreign)
            throw new IOException("A shortcut with the same name already exists: " + path);
        if (current == State.Owned && HasExpectedAppUserModelId(path)) return;
        if (!File.Exists(executable))
            throw new IOException("The desktop launcher is missing.");
        string folder = Path.GetDirectoryName(path);
        Directory.CreateDirectory(folder);
        string stage = Path.Combine(folder, ".17-setup-" + Guid.NewGuid().ToString("N") + ".lnk");
        try
        {
            Write(stage, executable, Description);
            if (Read(stage, executable, false) != State.Owned || !HasExpectedAppUserModelId(stage))
                throw new IOException("The shortcut could not be verified before publication.");
            if (current == State.Legacy || current == State.Owned)
            {
                State observed = Read(path, executable, allowLegacy);
                if (observed != current)
                    throw new IOException("The old shortcut changed during setup: " + path);
                File.Replace(stage, path, null);
            }
            else
            {
                File.Move(stage, path);
            }
        }
        finally { File.Delete(stage); }
    }

    internal static void ApplyChoices(string desktop, string startMenu, string executable, int choices, bool allowLegacy)
    {
        bool onDesktop = (choices & 1) != 0;
        bool onStartMenu = (choices & 2) != 0;
        if (choices != 0 && !File.Exists(ProductIcon(executable)))
            throw new IOException("The installed 17 OS icon is missing.");
        CheckConflict(desktop, executable, onDesktop, false);
        CheckConflict(startMenu, executable, onStartMenu, allowLegacy);
        Apply(desktop, executable, onDesktop, false);
        Apply(startMenu, executable, onStartMenu, allowLegacy);
    }

    private static void CheckConflict(string path, string executable, bool wanted, bool allowLegacy)
    {
        if (wanted && Read(path, executable, allowLegacy) == State.Foreign)
            throw new IOException("A shortcut with the same name already exists: " + path);
    }

    private static void Write(string path, string executable, string description)
    {
        var link = (IShellLink)new ShellLink();
        try
        {
            link.SetPath(executable);
            link.SetWorkingDirectory(Path.GetDirectoryName(executable));
            link.SetIconLocation(ProductIcon(executable), 0);
            link.SetDescription(description);
            var store = link as IPropertyStore;
            if (store != null)
            {
                PropertyKey appIdKey = AppUserModelIdKey();
                PropVariant val = PropVariant.FromString(AppUserModelId);
                try
                {
                    store.SetValue(ref appIdKey, ref val);
                    store.Commit();
                }
                finally { val.Clear(); }
            }
            ((IPersistFile)link).Save(path, true);
        }
        finally { Marshal.FinalReleaseComObject(link); }
    }

    private static bool HasExpectedAppUserModelId(string path)
    {
        var link = (IShellLink)new ShellLink();
        try
        {
            ((IPersistFile)link).Load(path, 0);
            var store = link as IPropertyStore;
            if (store == null) return false;
            PropertyKey appIdKey = AppUserModelIdKey();
            PropVariant val = new PropVariant();
            try
            {
                store.GetValue(ref appIdKey, out val);
                return String.Equals(val.AsString(), AppUserModelId, StringComparison.Ordinal);
            }
            finally { val.Clear(); }
        }
        catch (COMException)
        {
            return false;
        }
        finally { Marshal.FinalReleaseComObject(link); }
    }

    internal static void RefreshShellBranding(string root, bool registeredInstall)
    {
        if (String.IsNullOrEmpty(root)) return;
        string launcher = Path.Combine(root, "17OS.exe");
        string runtime = Path.Combine(root, "runtime", "17OSRuntime.exe");
        string icon = ProductIcon(launcher);
        try
        {
            using (var hkcu = RegistryKey.OpenBaseKey(RegistryHive.CurrentUser, RegistryView.Registry64))
            {
                bool isRegisteredRoot = registeredInstall;
                if (!isRegisteredRoot)
                {
                    using (var reg = hkcu.OpenSubKey(Registration, false))
                    {
                        string loc = reg == null ? null : reg.GetValue("InstallLocation") as string;
                        isRegisteredRoot = !String.IsNullOrEmpty(loc) && String.Equals(loc, root, StringComparison.OrdinalIgnoreCase);
                    }
                }
                using (var mui = hkcu.OpenSubKey(MuiCacheKeyPath, true))
                {
                    if (mui != null)
                    {
                        foreach (string exe in new[] { launcher, runtime })
                        {
                            string friendlyKey = exe + ".FriendlyAppName";
                            string companyKey = exe + ".ApplicationCompany";
                            bool hasExisting = mui.GetValue(friendlyKey) != null || mui.GetValue(companyKey) != null;
                            if ((isRegisteredRoot || hasExisting) && File.Exists(exe))
                            {
                                mui.SetValue(friendlyKey, BrandProductName, RegistryValueKind.String);
                                mui.SetValue(companyKey, BrandProductName, RegistryValueKind.String);
                            }
                        }
                    }
                }
                if (isRegisteredRoot)
                {
                    NotifyShellIconRefresh(launcher, runtime, icon);
                }
            }
        }
        catch { }
    }

    internal static void ClearShellBrandingCache(string root)
    {
        if (String.IsNullOrEmpty(root)) return;
        string launcher = Path.Combine(root, "17OS.exe");
        string runtime = Path.Combine(root, "runtime", "17OSRuntime.exe");
        try
        {
            using (var hkcu = RegistryKey.OpenBaseKey(RegistryHive.CurrentUser, RegistryView.Registry64))
            using (var mui = hkcu.OpenSubKey(MuiCacheKeyPath, true))
            {
                if (mui != null)
                {
                    foreach (string exe in new[] { launcher, runtime })
                    {
                        mui.DeleteValue(exe + ".FriendlyAppName", false);
                        mui.DeleteValue(exe + ".ApplicationCompany", false);
                    }
                }
            }
            SHChangeNotify(0x08000000, 0x3000, IntPtr.Zero, IntPtr.Zero);
        }
        catch { }
    }

    private static void NotifyShellIconRefresh(string launcher, string runtime, string icon)
    {
        try
        {
            foreach (string item in new[] { launcher, runtime, icon })
            {
                if (File.Exists(item))
                {
                    SHChangeNotify(0x00002000, 0x0005, item, null);
                }
            }
            SHChangeNotify(0x08000000, 0x3000, IntPtr.Zero, IntPtr.Zero);
        }
        catch { }
    }

    private static PropertyKey AppUserModelIdKey()
    {
        return new PropertyKey(new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), 5);
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern void SHChangeNotify(int wEventId, uint uFlags, string dwItem1, string dwItem2);

    [DllImport("shell32.dll")]
    private static extern void SHChangeNotify(int wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2);

    [DllImport("ole32.dll")]
    private static extern int PropVariantClear(ref PropVariant pvar);

    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    private struct PropertyKey
    {
        public Guid fmtid;
        public uint pid;
        public PropertyKey(Guid fmtid, uint pid)
        {
            this.fmtid = fmtid;
            this.pid = pid;
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PropVariant
    {
        public ushort vt;
        public ushort wReserved1;
        public ushort wReserved2;
        public ushort wReserved3;
        public IntPtr ptr;
        public IntPtr reservedData2;

        public static PropVariant FromString(string value)
        {
            var pv = new PropVariant();
            pv.vt = 31; // VT_LPWSTR
            pv.ptr = Marshal.StringToCoTaskMemUni(value);
            return pv;
        }

        public string AsString()
        {
            return vt == 31 && ptr != IntPtr.Zero ? Marshal.PtrToStringUni(ptr) : null;
        }

        public void Clear()
        {
            PropVariantClear(ref this);
        }
    }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    [Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99")]
    private interface IPropertyStore
    {
        void GetCount(out uint cProps);
        void GetAt(uint iProp, out PropertyKey pkey);
        void GetValue(ref PropertyKey key, out PropVariant pv);
        void SetValue(ref PropertyKey key, ref PropVariant pv);
        void Commit();
    }

    private static FileAttributes? GetAttributes(string path)
    {
        try { return File.GetAttributes(path); }
        catch (FileNotFoundException) { return null; }
        catch (DirectoryNotFoundException) { return null; }
    }

    [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
    private class ShellLink {}

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    [Guid("000214F9-0000-0000-C000-000000000046")]
    private interface IShellLink
    {
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder path, int size, IntPtr data, uint flags);
        void GetIDList(out IntPtr idList);
        void SetIDList(IntPtr idList);
        void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder value, int size);
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string value);
        void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder value, int size);
        void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string value);
        void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder value, int size);
        void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string value);
        void GetHotkey(out ushort value);
        void SetHotkey(ushort value);
        void GetShowCmd(out int value);
        void SetShowCmd(int value);
        void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder value, int size, out int index);
        void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string value, int index);
        void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string value, uint reserved);
        void Resolve(IntPtr window, uint flags);
        void SetPath([MarshalAs(UnmanagedType.LPWStr)] string value);
    }
}
