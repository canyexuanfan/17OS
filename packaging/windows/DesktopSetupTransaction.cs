using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

// Runs only as a child of the per-user installer. The application never loads it.
internal static class DesktopSetupTransaction
{
    private const string ProductDirectory = DesktopSetupShortcuts.Description;
    private const string LegacyProductDirectory = DesktopSetupShortcuts.LegacyProductDirectory;
    private const string Receipt = "desktop-install.tsv";
    private const string Uninstaller = "Uninstall.exe";
    private const string Header = "shiqi-desktop-install-v1\t";
    private const int MaxPayloadFiles = 511;
    private const int MaxReceiptBytes = 128 * 1024;
    private const long MaxUninstallerBytes = 4L * 1024 * 1024;
    private const long MaxPayloadBytes = 1024L * 1024 * 1024;
    // Chromium on Windows can create its spelling dictionary directory beside the executable.
    private const string ChromiumDictionaries = "Dictionaries";
    private static readonly string[] RetainedRoots = { ".workspace", "plugins", "resources/app/bin/plugins", ChromiumDictionaries };
    private static readonly StringComparer WindowsPaths = StringComparer.OrdinalIgnoreCase;
    private static readonly Regex RelativePath = new Regex(
        @"\A(?:[a-zA-Z0-9_-][a-zA-Z0-9._-]*/)*[a-zA-Z0-9_-][a-zA-Z0-9._-]*\z",
        RegexOptions.CultureInvariant);
    private static readonly Regex Digest = new Regex(@"\A[a-f0-9]{64}\z", RegexOptions.CultureInvariant);
    private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);

    private sealed class Entry
    {
        internal string Path;
        internal long Size;
        internal string Hash;
    }

    private sealed class Inventory
    {
        internal Version Version;
        internal readonly Dictionary<string, Entry> Files = new Dictionary<string, Entry>(WindowsPaths);
        internal readonly HashSet<string> Directories = new HashSet<string>(WindowsPaths);
        internal readonly List<string> Retained = new List<string>();
    }

    private sealed class Recovery
    {
        internal string Directory;
        internal string Program;
        internal string Ticket;
        internal Inventory Inventory;
    }

    private sealed class SetupError : Exception
    {
        internal readonly int Code;
        internal SetupError(int code, string message) : base(message) { Code = code; }
    }

    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            if (args.Length < 2) throw new SetupError(10, "Missing installation parameters.");
            string root = AbsoluteDirectory(args[1]);
            string leaf = Path.GetFileName(root);
            bool legacy = WindowsPaths.Equals(leaf, LegacyProductDirectory);
            if (!legacy && !WindowsPaths.Equals(leaf, ProductDirectory))
                throw new SetupError(10, "Select an installation folder named 17 OS.");
            string parent = Path.GetDirectoryName(root);
            string previous = root + ".previous";
            using (var mutex = new Mutex(false, @"Global\ShiqiDesktopSetup-" + HashBytes(Utf8.GetBytes(root.ToUpperInvariant()))))
            {
                bool entered;
                try { entered = mutex.WaitOne(0); }
                catch (AbandonedMutexException) { entered = true; }
                if (!entered) throw new SetupError(11, "Another installer is using this folder.");
                try
                {
                    bool preparing = args.Length == 2 && args[0] == "check";
                    if (preparing) EnsureParent(parent);
                    else CheckAncestors(parent);
                    // The old leaf remains available for verified in-place upgrades.
                    // A retained upgrade can still complete its shortcut transaction.
                    if (legacy && !Attributes(Path.Combine(root, Receipt)).HasValue &&
                        args[0] != "shortcut-remove")
                        throw new SetupError(10, "The former installation directory has no installation receipt.");
                    if (Attributes(previous).HasValue && !AdmitsShortcutCompletion(root, previous, args[0]))
                        throw new SetupError(13, "An earlier setup retained this recovery folder. Review it before retrying: " + previous);
                    if (args[0] == "shortcut-plan" || args[0] == "shortcut-apply" || args[0] == "shortcut-remove")
                        return DesktopSetupShortcuts.InstallationCommand(root, args);
                    if (preparing)
                    {
                        if (ReadInstalled(root) != null) CheckProcessImages(root);
                        return 0;
                    }
                    if (args.Length == 2 && args[0] == "stop-owned")
                    {
                        StopOwnedProcesses(root);
                        return 0;
                    }
                    if ((args.Length == 4 || args.Length == 5) && args[0] == "write-storage-root")
                    {
                        WriteStorageRoot(root, args[2], args[3], args.Length == 5 ? args[4] : null);
                        return 0;
                    }
                    if (args.Length == 3 && (args[0] == "install" || args[0] == "discard-empty-stage"))
                    {
                        string stage = AbsoluteDirectory(args[2]);
                        if (WindowsPaths.Equals(stage, root) ||
                            !WindowsPaths.Equals(Path.GetDirectoryName(stage), parent))
                            throw new SetupError(10, "The staging directory must be a separate sibling of the installation.");
                        if (args[0] == "install") Install(root, stage, previous);
                        else DiscardEmptyStage(stage);
                        return 0;
                    }
                    if (args.Length == 2 && args[0] == "uninstall")
                    {
                        Uninstall(root, previous);
                        return 0;
                    }
                    if (args.Length == 2 && args[0] == "restore-previous")
                    {
                        Console.Write(RestorePrevious(root, previous).ToString());
                        return 0;
                    }
                    throw new SetupError(10, "Unknown installation request.");
                }
                finally { mutex.ReleaseMutex(); }
            }
        }
        catch (SetupError error) { Console.Error.WriteLine(error.Message); return error.Code; }
        catch (Exception error)
        {
            if (!IsFileError(error) && !(error is ArgumentException) &&
                !(error is System.ComponentModel.Win32Exception) &&
                !(error is System.Runtime.InteropServices.COMException) &&
                !(error is System.Security.SecurityException)) throw;
            Console.Error.WriteLine(error.Message);
            return 12;
        }
    }

    private static void WriteStorageRoot(string installRoot, string pointerFileArg, string dataDirArg, string prevDataDirArg)
    {
        if (String.IsNullOrWhiteSpace(pointerFileArg) || String.IsNullOrWhiteSpace(dataDirArg))
            throw new SetupError(10, "Missing data storage location.");
        string pointerFile = Path.GetFullPath(pointerFileArg);
        string pointerParent = Path.GetDirectoryName(pointerFile);
        if (String.IsNullOrEmpty(pointerParent))
            throw new SetupError(10, "Invalid storage pointer directory.");
        string dataRoot = AbsoluteDirectory(dataDirArg);
        if (WindowsPaths.Equals(dataRoot, installRoot) ||
            dataRoot.StartsWith(installRoot + "\\", StringComparison.OrdinalIgnoreCase) ||
            installRoot.StartsWith(dataRoot + "\\", StringComparison.OrdinalIgnoreCase))
            throw new SetupError(10, "The data storage folder must be separate from the program folder.");
        EnsureParent(dataRoot);
        EnsureParent(pointerParent);
        FileAttributes? ptrAttr = Attributes(pointerFile);
        if (ptrAttr.HasValue && (ptrAttr.Value & (FileAttributes.Directory | FileAttributes.ReparsePoint)) != 0)
            throw new SetupError(10, "The storage pointer file is redirected.");
        if (!String.IsNullOrWhiteSpace(prevDataDirArg))
        {
            string prevRoot = AbsoluteDirectory(prevDataDirArg);
            if (!WindowsPaths.Equals(prevRoot, dataRoot))
            {
                string prevPtr = Path.Combine(pointerParent, "storage-prev-root.txt");
                FileAttributes? prevAttr = Attributes(prevPtr);
                if (!prevAttr.HasValue || (prevAttr.Value & (FileAttributes.Directory | FileAttributes.ReparsePoint)) == 0)
                {
                    try { File.WriteAllText(prevPtr, prevRoot + "\n", Utf8); } catch { }
                }
            }
        }
        string tmp = pointerFile + "." + Process.GetCurrentProcess().Id.ToString(CultureInfo.InvariantCulture) + ".tmp";
        try
        {
            File.WriteAllText(tmp, dataRoot + "\n", Utf8);
            if (File.Exists(pointerFile)) File.Delete(pointerFile);
            File.Move(tmp, pointerFile);
        }
        finally
        {
            if (File.Exists(tmp)) { try { File.Delete(tmp); } catch { } }
        }
    }

    private static void Install(string root, string stage, string previous)
    {
        Inventory incoming = ReadInventory(stage, true);
        Inventory installed = ReadInstalled(root);
        if (installed != null && installed.Version != null && incoming.Version < installed.Version)
            throw new SetupError(10, "This installer would replace a newer desktop version.");
        if (installed != null) CheckProcessImages(root);
        Recovery recovery = ReadRecovery(root, installed);
        bool retainOld = installed != null && installed.Version != null && installed.Version < incoming.Version;

        // The uninstaller is generated by the enclosing NSIS package. Record its
        // exact bytes alongside the validated, embedded payload before publishing.
        var uninstall = Describe(stage, Uninstaller);
        if (uninstall.Size < 1 || uninstall.Size > MaxUninstallerBytes)
            throw new SetupError(10, "The uninstaller exceeds its file size limit.");
        string receiptPath = Child(stage, Receipt);
        string uninstallRow = Format(uninstall) + "\r\n";
        if (new FileInfo(receiptPath).Length + Utf8.GetByteCount(uninstallRow) > MaxReceiptBytes)
            throw new SetupError(10, "The desktop file list exceeds its size limit including the uninstaller.");
        File.AppendAllText(receiptPath, uninstallRow, Utf8);
        Entry stagedReceipt = Describe(stage, Receipt);
        incoming.Files.Add(Uninstaller, uninstall);
        if (installed == null)
        {
            MoveDirectoryWithRetry(stage, root);
            DesktopSetupShortcuts.RefreshShellBranding(root, false);
            return;
        }

        MoveDirectoryWithRetry(root, previous);
        var moved = new List<string>();
        bool installedNew = false;
        try
        {
            MoveDirectoryWithRetry(stage, root);
            installedNew = true;
            TransferRetained(previous, root, installed.Retained, moved);
        }
        catch (Exception error)
        {
            if (!IsFileError(error)) throw;
            try
            {
                RestoreRetained(root, previous, moved);
                if (installedNew) Directory.Move(root, stage);
                Directory.Move(previous, root);
            }
            catch (Exception rollback)
            {
                if (!IsFileError(rollback)) throw;
                throw new SetupError(13, "Setup could not restore the previous program folder. Recovery folder: " + previous + ". " + rollback.Message);
            }
            if (installed.Version != null)
            {
                string detail = error.Message;
                try
                {
                    CheckAncestors(stage);
                    RequireFile(receiptPath);
                    if (new FileInfo(receiptPath).Length != stagedReceipt.Size || Describe(stage, Receipt).Hash != stagedReceipt.Hash)
                        throw new SetupError(10, "The rolled-back staging receipt has changed.");
                    RemoveOwnedProgram(stage, incoming);
                }
                catch (Exception cleanup)
                {
                    if (!IsFileError(cleanup) && !(cleanup is SetupError)) throw;
                    detail += "\r\nSetup retained the staged path: " + stage + ". " + cleanup.Message;
                }
                throw new SetupError(12, "S17_SETUP_PREVIOUS_RESTORED:" + detail);
            }
            throw;
        }
        if (recovery != null) RemoveRecovery(recovery);
        if (retainOld) RetainPrevious(root, previous);
        else FinishRemoval(root, previous, installed, stagedReceipt.Hash);
        DesktopSetupShortcuts.RefreshShellBranding(root, false);
    }

    private static void Uninstall(string root, string previous)
    {
        Inventory installed = ReadInstalled(root);
        if (installed == null || installed.Version == null)
            throw new SetupError(10, "No owned desktop installation was found.");
        CheckProcessImages(root);
        Recovery recovery = ReadRecovery(root, installed);
        if (recovery != null) RemoveRecovery(recovery);
        MoveDirectoryWithRetry(root, previous);
        var moved = new List<string>();
        try
        {
            TransferRetained(previous, root, installed.Retained, moved);
            ArchiveDictionariesForRollback(root, moved);
        }
        catch (Exception error)
        {
            if (!IsFileError(error) && !(error is SetupError)) throw;
            try
            {
                RestoreRetained(root, previous, moved);
                RemoveEmptyAncestors(root);
                Directory.Move(previous, root);
            }
            catch (Exception rollback)
            {
                if (!IsFileError(rollback)) throw;
                throw new SetupError(13, "Uninstall could not restore the program folder. Recovery folder: " + previous + ". " + rollback.Message);
            }
            throw;
        }
        FinishRemoval(root, previous, installed, null);
    }

    private static string RecoveryIdentity(string root, string program)
    {
        return HashBytes(Utf8.GetBytes("s17-setup-rollback/1\n" + root.ToUpperInvariant() + "\n" +
            Describe(root, Receipt).Hash + "\n" + Describe(program, Receipt).Hash));
    }

    private static Recovery ReadRecovery(string root, Inventory active)
    {
        string directory = root + ".rollback";
        if (!Attributes(directory).HasValue) return null;
        CheckAncestors(directory);
        if (active == null || active.Version == null ||
            Directory.EnumerateFileSystemEntries(directory).Take(3).Count() != 2)
            throw new SetupError(13, "The retained desktop recovery has no matching installation.");
        string program = Child(directory, "program"), ticket = Child(directory, "pair");
        CheckAncestors(program);
        RequireFile(ticket);
        if (new FileInfo(ticket).Length != 64 ||
            File.ReadAllText(ticket, Utf8) != RecoveryIdentity(root, program))
            throw new SetupError(13, "The retained desktop recovery receipt does not match.");
        Inventory inventory = ReadInventory(program, false);
        if (inventory.Version >= active.Version || inventory.Retained.Count != 0)
            throw new SetupError(13, "The retained desktop recovery is not an older program-only inventory.");
        return new Recovery { Directory = directory, Program = program, Ticket = ticket, Inventory = inventory };
    }

    private static void RetainPrevious(string root, string previous)
    {
        string directory = root + ".rollback";
        if (Attributes(directory).HasValue)
            throw new SetupError(13, "The previous program remains in " + previous + "; recovery storage is occupied.");
        string identity = RecoveryIdentity(root, previous);
        Directory.CreateDirectory(directory);
        CheckAncestors(directory);
        string ticket = Child(directory, "pair");
        using (var file = new FileStream(ticket, FileMode.CreateNew, FileAccess.Write, FileShare.None))
        {
            byte[] bytes = Utf8.GetBytes(identity);
            file.Write(bytes, 0, bytes.Length);
            file.Flush(true);
        }
        Directory.Move(previous, Child(directory, "program"));
    }

    private static void RemoveRecovery(Recovery recovery)
    {
        RemoveOwnedProgram(recovery.Program, recovery.Inventory);
        File.Delete(recovery.Ticket);
        Directory.Delete(recovery.Directory);
    }

    private static Version RestorePrevious(string root, string previous)
    {
        Inventory active = ReadInstalled(root);
        Recovery recovery = ReadRecovery(root, active);
        if (recovery == null) throw new SetupError(10, "There is no retained desktop version to restore.");
        CheckProcessImages(root);
        CheckProcessImages(recovery.Program);
        Directory.Move(root, previous);
        var moved = new List<string>();
        bool restored = false;
        try
        {
            Directory.Move(recovery.Program, root);
            restored = true;
            TransferRetained(previous, root, active.Retained, moved);
        }
        catch (Exception error)
        {
            if (!IsFileError(error) && !(error is SetupError)) throw;
            try
            {
                RestoreRetained(root, previous, moved);
                if (restored) Directory.Move(root, recovery.Program);
                Directory.Move(previous, root);
            }
            catch (Exception rollback)
            {
                if (!IsFileError(rollback) && !(rollback is SetupError)) throw;
                throw new SetupError(13, "Setup retained interrupted recovery at " + previous + ". " + rollback.Message);
            }
            throw;
        }
        File.Delete(recovery.Ticket);
        Directory.Delete(recovery.Directory);
        FinishRemoval(root, previous, active, Describe(root, Receipt).Hash);
        DesktopSetupShortcuts.RefreshShellBranding(root, false);
        return recovery.Inventory.Version;
    }

    private static void ArchiveDictionariesForRollback(string root, List<string> moved)
    {
        string dictionaries = moved.FirstOrDefault(path => WindowsPaths.Equals(path, ChromiumDictionaries));
        if (dictionaries == null) return;

        // Older helpers accept the retained workspace, but reject a top-level Dictionaries folder.
        string workspace = Child(root, moved.FirstOrDefault(path => WindowsPaths.Equals(path, ".workspace")) ?? ".workspace");
        bool created = !Attributes(workspace).HasValue;
        if (created) Directory.CreateDirectory(workspace);
        try
        {
            CheckAncestors(workspace);
            string source = Child(root, dictionaries);
            CheckAncestors(source);
            Directory.Move(source,
                Child(workspace, "chromium-dictionaries-" + Guid.NewGuid().ToString("N")));
        }
        catch
        {
            if (created)
            {
                CheckAncestors(workspace);
                Directory.Delete(workspace);
            }
            throw;
        }
    }

    private static void FinishRemoval(string root, string previous, Inventory installed, string activeReceipt)
    {
        try
        {
            RemoveOwnedProgram(previous, installed);
        }
        catch (Exception error)
        {
            if (!IsFileError(error) && !(error is SetupError)) throw;
            string detail = "The new program state is active. Setup kept remaining previous files here: " + previous + ". " + error.Message;
            try
            {
                string verb = activeReceipt == null ? "shortcut-remove" : "shortcut-apply";
                string marker = CompletionMarker();
                using (var file = new FileStream(marker, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    byte[] bytes = Utf8.GetBytes(CompletionIdentity(root, verb, activeReceipt));
                    file.Write(bytes, 0, bytes.Length);
                }
            }
            catch (Exception warning)
            {
                if (!IsFileError(warning) && !(warning is SetupError)) throw;
                detail += " Setup could not record shortcut completion: " + warning.Message;
            }
            throw new SetupError(14, detail);
        }
    }

    // The extracted helper has a private folder for this installer invocation.
    private static string CompletionMarker()
    {
        string folder = Path.GetDirectoryName(typeof(DesktopSetupTransaction).Assembly.Location);
        CheckAncestors(folder);
        return Path.Combine(folder, "setup-shortcut-completion");
    }

    private static string CompletionIdentity(string root, string verb, string activeReceipt)
    {
        return HashBytes(Utf8.GetBytes(verb + "\n" + root.ToUpperInvariant() + "\n" + activeReceipt));
    }

    private static bool AdmitsShortcutCompletion(string root, string previous, string verb)
    {
        if (verb != "shortcut-apply" && verb != "shortcut-remove") return false;
        try
        {
            CheckAncestors(previous);
            string marker = CompletionMarker();
            RequireFile(marker);
            string observed;
            using (var file = new FileStream(marker, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                if (file.Length != 64) return false;
                using (var reader = new StreamReader(file, Utf8, false))
                    observed = reader.ReadToEnd();
            }
            var current = ReadInstalled(root);
            bool isInstalled = current != null && current.Version != null;
            if (isInstalled != (verb == "shortcut-apply")) return false;
            string activeReceipt = isInstalled ? Describe(root, Receipt).Hash : null;
            return String.Equals(observed, CompletionIdentity(root, verb, activeReceipt), StringComparison.Ordinal);
        }
        catch (Exception error)
        {
            if (!IsFileError(error) && !(error is SetupError) && !(error is DecoderFallbackException)) throw;
            return false;
        }
    }

    private static void RemoveOwnedProgram(string root, Inventory program)
    {
        // Verify the whole known inventory before the first removal.
        var remaining = new Inventory();
        foreach (Entry entry in program.Files.Values)
        {
            remaining.Files.Add(entry.Path, entry);
            AddParents(remaining, entry.Path);
        }
        Inspect(root, remaining, false, program.Version != null);
        foreach (Entry entry in remaining.Files.Values)
            File.Delete(Child(root, entry.Path));
        foreach (string directory in remaining.Directories.OrderByDescending(path => path.Length))
            Directory.Delete(Child(root, directory));
        if (program.Version != null) File.Delete(Path.Combine(root, Receipt));
        RemoveEmptyAncestors(root);
    }

    private static void DiscardEmptyStage(string stage)
    {
        if (!Regex.IsMatch(Path.GetFileName(stage), @"\Ans[A-Za-z0-9]{1,12}\.tmp\z", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant))
            throw new SetupError(10, "The retry staging path does not name an installer temporary directory.");
        if (!Attributes(stage).HasValue) return;
        CheckAncestors(stage);
        string receipt = Child(stage, Receipt);
        if (Attributes(receipt).HasValue)
        {
            var remaining = ReadManifest(stage, false);
            // The retry may reclaim directories after a verified file cleanup. It never deletes payload files.
            remaining.Files.Clear();
            Inspect(stage, remaining, false, true);
            foreach (string directory in remaining.Directories.OrderByDescending(path => path.Length))
            {
                string path = Child(stage, directory);
                if (Attributes(path).HasValue) Directory.Delete(path);
            }
            File.Delete(receipt);
            RemoveEmptyAncestors(stage);
        }
        else Directory.Delete(stage);
    }

    private static void TransferRetained(string from, string to, List<string> retained, List<string> moved)
    {
        foreach (string path in retained)
        {
            string target = Child(to, path);
            Directory.CreateDirectory(Path.GetDirectoryName(target));
            Directory.Move(Child(from, path), target);
            moved.Add(path);
        }
    }

    private static void RestoreRetained(string from, string to, List<string> moved)
    {
        for (int i = moved.Count - 1; i >= 0; i--)
            Directory.Move(Child(from, moved[i]), Child(to, moved[i]));
    }

    private static void RemoveEmptyAncestors(string root)
    {
        string[] paths = { "resources/app/bin", "resources/app", "resources" };
        foreach (string path in paths)
        {
            string full = Child(root, path);
            if (Directory.Exists(full)) Directory.Delete(full);
        }
        if (Directory.Exists(root)) Directory.Delete(root);
    }

    private static Inventory ReadInstalled(string root)
    {
        if (!Attributes(root).HasValue) return null;
        CheckAncestors(root);
        if (Attributes(Path.Combine(root, Receipt)).HasValue) return ReadInventory(root, false);
        var retainedOnly = new Inventory();
        Inspect(root, retainedOnly, true, false);
        if (retainedOnly.Retained.Count == 0 && Directory.EnumerateFileSystemEntries(root).Any())
            throw new SetupError(10, "Select an empty folder or an owned 17 OS installation.");
        return retainedOnly;
    }

    private static Inventory ReadInventory(string root, bool staged)
    {
        var inventory = ReadManifest(root, staged);
        Inspect(root, inventory, !staged, true, staged);
        return inventory;
    }

    private static Inventory ReadManifest(string root, bool staged)
    {
        CheckAncestors(root);
        string receipt = Path.Combine(root, Receipt);
        RequireFile(receipt);
        if (new FileInfo(receipt).Length > MaxReceiptBytes)
            throw new SetupError(10, "The desktop file list exceeds its size limit.");
        string[] lines = File.ReadAllLines(receipt, Utf8);
        int lineLimit = MaxPayloadFiles + (staged ? 1 : 2);
        if (lines.Length < 2 || lines.Length > lineLimit || !lines[0].StartsWith(Header, StringComparison.Ordinal))
            throw new SetupError(10, "The desktop file list has an invalid header.");
        string version = lines[0].Substring(Header.Length);
        Version parsedVersion;
        if (!Version.TryParse(version, out parsedVersion) || parsedVersion.Build < 0 ||
            parsedVersion.Revision != -1 || parsedVersion.ToString() != version)
            throw new SetupError(10, "The desktop package version is invalid.");
        var inventory = new Inventory { Version = parsedVersion };
        long remaining = MaxPayloadBytes;
        foreach (string line in lines.Skip(1))
        {
            string[] fields = line.Split('\t');
            long size;
            if (fields.Length != 3 || !Digest.IsMatch(fields[0]) ||
                !long.TryParse(fields[1], NumberStyles.None, CultureInfo.InvariantCulture, out size) ||
                !ValidProgramPath(fields[2]) ||
                WindowsPaths.Equals(fields[2], Receipt) || inventory.Files.ContainsKey(fields[2]))
                throw new SetupError(10, "The desktop file list contains an invalid or duplicate entry.");
            if (WindowsPaths.Equals(fields[2], Uninstaller))
            {
                if (staged || size < 1 || size > MaxUninstallerBytes)
                    throw new SetupError(10, "The uninstaller has an invalid file list entry.");
            }
            else
            {
                if (size > remaining)
                    throw new SetupError(10, "The desktop payload exceeds its size limit.");
                remaining -= size;
            }
            inventory.Files.Add(fields[2], new Entry { Path = fields[2], Size = size, Hash = fields[0] });
            AddParents(inventory, fields[2]);
        }
        if (!inventory.Files.ContainsKey("17OS.exe") || inventory.Files.ContainsKey(Uninstaller) == staged)
            throw new SetupError(10, "The desktop file list does not identify the installed program.");
        return inventory;
    }

    private static void Inspect(string root, Inventory inventory, bool allowRetained, bool hasReceipt, bool staged = false)
    {
        var pending = new Stack<string>();
        var found = new HashSet<string>(WindowsPaths);
        pending.Push("");
        int remaining = 1024;
        while (pending.Count > 0)
        {
            string directory = pending.Pop();
            foreach (string full in Directory.EnumerateFileSystemEntries(Child(root, directory)))
            {
                if (--remaining < 0) throw new SetupError(10, "The desktop folder exceeds its inventory limit.");
                string path = directory + (directory.Length == 0 ? "" : "/") + Path.GetFileName(full);
                FileAttributes kind = File.GetAttributes(full);
                if ((kind & FileAttributes.ReparsePoint) != 0)
                    throw new SetupError(10, "The setup folder contains a redirected path: " + path);
                if ((kind & FileAttributes.Directory) != 0)
                {
                    if (allowRetained && RetainedRoots.Contains(path, WindowsPaths)) inventory.Retained.Add(path);
                    else if (inventory.Directories.Contains(path) || IsRetainedParent(path)) pending.Push(path);
                    else throw new SetupError(10, "The desktop folder contains an unowned directory: " + path);
                    continue;
                }
                if ((hasReceipt && WindowsPaths.Equals(path, Receipt)) || (staged && WindowsPaths.Equals(path, Uninstaller)))
                    continue;
                Entry entry;
                if (!inventory.Files.TryGetValue(path, out entry) || !found.Add(path))
                    throw new SetupError(10, "The desktop folder contains an unowned file: " + path);
                Entry actual = Describe(root, path);
                if (actual.Size != entry.Size || actual.Hash != entry.Hash)
                    throw new SetupError(10, "An owned desktop file has changed: " + path);
            }
        }
        if (found.Count != inventory.Files.Count)
            throw new SetupError(10, "The desktop folder is missing a file in its inventory.");
    }

    private static string AbsoluteDirectory(string path)
    {
        if (path.Length < 4 || !char.IsLetter(path[0]) || path[1] != ':' || path[2] != '\\' ||
            path.IndexOf(':', 2) >= 0 || path.Any(char.IsControl))
            throw new SetupError(10, "Use an absolute local Windows folder.");
        string normalized = Path.GetFullPath(path).TrimEnd('\\');
        if (!WindowsPaths.Equals(normalized, path.TrimEnd('\\')))
            throw new SetupError(10, "Use the exact installation path without relative segments or trailing dots.");
        return normalized;
    }

    private static void CheckAncestors(string path)
    {
        for (var directory = new DirectoryInfo(path); directory != null; directory = directory.Parent)
        {
            FileAttributes attributes = File.GetAttributes(directory.FullName);
            if ((attributes & (FileAttributes.Directory | FileAttributes.ReparsePoint)) != FileAttributes.Directory)
                throw new SetupError(10, "Use a normal folder without filesystem redirects.");
        }
    }

    private static void EnsureParent(string path)
    {
        var missing = new Stack<string>();
        string current = path;
        while (!Attributes(current).HasValue)
        {
            missing.Push(current);
            current = Path.GetDirectoryName(current);
            if (current == null) throw new SetupError(10, "The installation volume is unavailable.");
        }
        CheckAncestors(current);
        while (missing.Count > 0)
        {
            current = missing.Pop();
            Directory.CreateDirectory(current);
            CheckAncestors(current);
        }
    }

    private static FileAttributes? Attributes(string path)
    {
        try { return File.GetAttributes(path); }
        catch (FileNotFoundException) { return null; }
        catch (DirectoryNotFoundException) { return null; }
    }

    private static void RequireFile(string path)
    {
        if ((File.GetAttributes(path) & (FileAttributes.Directory | FileAttributes.ReparsePoint)) != 0)
            throw new SetupError(10, "The file is redirected or is a directory: " + path);
    }

    private static bool ValidProgramPath(string path)
    {
        return path.Length <= 240 && RelativePath.IsMatch(path) && !path.Split('/').Any(part =>
            part.EndsWith(".", StringComparison.Ordinal) ||
            Regex.IsMatch(part, @"\A(?:CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(?:\.|\z)", RegexOptions.IgnoreCase)) &&
            !RetainedRoots.Any(parent => WindowsPaths.Equals(parent, path) ||
                path.StartsWith(parent + "/", StringComparison.OrdinalIgnoreCase));
    }

    private static bool IsRetainedParent(string path)
    {
        return RetainedRoots.Any(child => child.StartsWith(path + "/", StringComparison.OrdinalIgnoreCase));
    }

    private static void AddParents(Inventory inventory, string path)
    {
        for (int separator = path.LastIndexOf('/'); separator >= 0; separator = path.LastIndexOf('/', separator - 1))
            inventory.Directories.Add(path.Substring(0, separator));
    }

    private static string Child(string root, string path) { return Path.Combine(root, path.Replace('/', '\\')); }
    private static bool IsFileError(Exception error) { return error is IOException || error is UnauthorizedAccessException; }
    private static string Format(Entry entry) { return entry.Hash + "\t" + entry.Size.ToString(CultureInfo.InvariantCulture) + "\t" + entry.Path; }

    private static Entry Describe(string root, string path)
    {
        string full = Child(root, path);
        RequireFile(full);
        using (var stream = new FileStream(full, FileMode.Open, FileAccess.Read, FileShare.Read))
        using (var sha = SHA256.Create())
        {
            if (stream.Length > MaxPayloadBytes) throw new SetupError(10, "A desktop file exceeds its size limit.");
            return new Entry { Path = path, Size = stream.Length, Hash = Hex(sha.ComputeHash(stream)) };
        }
    }

    private static void MoveDirectoryWithRetry(string source, string destination)
    {
        for (int attempt = 0; ; attempt++)
        {
            try
            {
                Directory.Move(source, destination);
                return;
            }
            catch (Exception error)
            {
                if (!IsFileError(error) || attempt >= 20) throw;
                Thread.Sleep(150);
            }
        }
    }

    private static void StopOwnedProcesses(string root)
    {
        int selfId = Process.GetCurrentProcess().Id;
        string prefix = root + "\\";
        string uninstallerPath = Path.Combine(root, Uninstaller);
        var running = new List<Process>();
        try
        {
            foreach (Process process in Process.GetProcesses())
            {
                bool keep = false;
                try
                {
                    if (process.Id != selfId && !process.HasExited)
                    {
                        string image = process.MainModule.FileName;
                        if (image.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) &&
                            !WindowsPaths.Equals(image, uninstallerPath))
                        {
                            running.Add(process);
                            keep = true;
                        }
                    }
                }
                catch { }
                finally { if (!keep) process.Dispose(); }
            }
            if (running.Count == 0) return;

            foreach (Process process in running)
            {
                try { if (!process.HasExited) process.CloseMainWindow(); } catch { }
            }
            var timer = Stopwatch.StartNew();
            while (timer.ElapsedMilliseconds < 3500)
            {
                bool anyAlive = false;
                foreach (Process process in running)
                {
                    try { if (!process.HasExited) { anyAlive = true; break; } } catch { }
                }
                if (!anyAlive) return;
                Thread.Sleep(120);
            }
            foreach (Process process in running)
            {
                try { if (!process.HasExited) process.Kill(); } catch { }
            }
            foreach (Process process in running)
            {
                try { if (!process.HasExited) process.WaitForExit(2000); } catch { }
            }
        }
        finally
        {
            foreach (Process process in running) process.Dispose();
        }
    }

    private static void CheckProcessImages(string root)
    {
        foreach (string name in new[] { "17OS", "17OSRuntime", "Shiqi-Agent", "DesktopRuntime", "shiqi-agent-runtime-host" })
        {
            foreach (Process process in Process.GetProcessesByName(name))
            {
                using (process)
                {
                    if (process.HasExited) continue;
                    string image;
                    try { image = process.MainModule.FileName; }
                    catch (InvalidOperationException) { if (process.HasExited) continue; throw; }
                    if (image.StartsWith(root + "\\", StringComparison.OrdinalIgnoreCase))
                        throw new SetupError(11, "Close 17 OS before changing the installed program.");
                }
            }
        }
    }

    private static string HashBytes(byte[] bytes)
    {
        using (var sha = SHA256.Create()) return Hex(sha.ComputeHash(bytes));
    }

    private static string Hex(byte[] bytes) { return BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant(); }
}
