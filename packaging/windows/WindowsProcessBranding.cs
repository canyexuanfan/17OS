using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;

internal static class WindowsProcessBranding
{
    private const uint ReadResourceModule = 0x22;
    private static readonly int[] BrandTypes = { 3, 14, 16 };
    private static readonly int[] ManifestType = { 24 };

    private sealed class Resource
    {
        internal int Type;
        internal IntPtr Name;
        internal ushort Language;
        internal byte[] Data;
    }

    private delegate bool NameCallback(IntPtr module, IntPtr type, IntPtr name, IntPtr parameter);
    private delegate bool LanguageCallback(IntPtr module, IntPtr type, IntPtr name, ushort language, IntPtr parameter);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr LoadLibraryExW(string file, IntPtr reserved, uint flags);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool FreeLibrary(IntPtr module);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool EnumResourceNamesW(IntPtr module, IntPtr type, NameCallback callback, IntPtr parameter);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool EnumResourceLanguagesW(IntPtr module, IntPtr type, IntPtr name,
        LanguageCallback callback, IntPtr parameter);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr FindResourceExW(IntPtr module, IntPtr type, IntPtr name, ushort language);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint SizeofResource(IntPtr module, IntPtr resource);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr LoadResource(IntPtr module, IntPtr resource);
    [DllImport("kernel32.dll")]
    private static extern IntPtr LockResource(IntPtr loaded);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr BeginUpdateResourceW(string file, bool deleteAll);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool UpdateResourceW(IntPtr update, IntPtr type, IntPtr name, ushort language, byte[] data, uint size);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool EndUpdateResourceW(IntPtr update, bool discard);

    private static List<Resource> Read(string file, int[] types, bool contents)
    {
        var module = LoadLibraryExW(file, IntPtr.Zero, ReadResourceModule);
        if (module == IntPtr.Zero) throw new Win32Exception();
        var resources = new List<Resource>();
        try
        {
            foreach (int type in types)
            {
                var names = new List<IntPtr>();
                bool readNames = EnumResourceNamesW(module, new IntPtr(type), (handle, kind, name, argument) =>
                {
                    if (name.ToInt64() < 1 || name.ToInt64() > UInt16.MaxValue || names.Count >= 32) return false;
                    names.Add(name);
                    return true;
                }, IntPtr.Zero);
                if (!readNames) throw new Win32Exception();
                foreach (var name in names)
                {
                    bool readLanguages = EnumResourceLanguagesW(module, new IntPtr(type), name,
                        (handle, kind, identifier, language, argument) =>
                        {
                            if (resources.Count >= 64) return false;
                            resources.Add(new Resource { Type = type, Name = name, Language = language });
                            return true;
                        }, IntPtr.Zero);
                    if (!readLanguages) throw new Win32Exception();
                }
            }
            if (contents)
            {
                foreach (var item in resources)
                {
                    var resource = FindResourceExW(module, new IntPtr(item.Type), item.Name, item.Language);
                    if (resource == IntPtr.Zero) throw new Win32Exception();
                    uint bytes = SizeofResource(module, resource);
                    if (bytes == 0 || bytes > 256 * 1024) throw new InvalidDataException("Invalid PE resource size.");
                    var loaded = LoadResource(module, resource);
                    if (loaded == IntPtr.Zero) throw new Win32Exception();
                    var address = LockResource(loaded);
                    if (address == IntPtr.Zero) throw new InvalidDataException("Could not read PE resource.");
                    item.Data = new byte[bytes];
                    Marshal.Copy(address, item.Data, 0, item.Data.Length);
                }
            }
            return resources;
        }
        finally { FreeLibrary(module); }
    }

    private static bool SameId(Resource left, Resource right)
    {
        return left.Type == right.Type && left.Name == right.Name && left.Language == right.Language;
    }

    private static bool SameResources(List<Resource> left, List<Resource> right)
    {
        return left.Count == right.Count &&
            left.All(resource => right.Any(candidate => SameId(resource, candidate) && resource.Data.SequenceEqual(candidate.Data)));
    }

    private static void Replace(string target, List<Resource> replacement, List<Resource> original)
    {
        var update = BeginUpdateResourceW(target, false);
        if (update == IntPtr.Zero) throw new Win32Exception();
        try
        {
            foreach (var item in original.Where(item => !replacement.Any(candidate => SameId(item, candidate))))
            {
                if (!UpdateResourceW(update, new IntPtr(item.Type), item.Name, item.Language, null, 0))
                    throw new Win32Exception();
            }
            foreach (var item in replacement)
            {
                if (!UpdateResourceW(update, new IntPtr(item.Type), item.Name, item.Language, item.Data, (uint)item.Data.Length))
                    throw new Win32Exception();
            }
        }
        catch
        {
            EndUpdateResourceW(update, true);
            throw;
        }
        if (!EndUpdateResourceW(update, false)) throw new Win32Exception();
    }

    private static int Main(string[] args)
    {
        try
        {
            if (args.Length != 1 || !Path.IsPathRooted(args[0])) throw new ArgumentException("An absolute staged runtime is required.");
            var target = args[0];
            var self = typeof(WindowsProcessBranding).Assembly.Location;
            var brand = Read(self, BrandTypes, true);
            var manifest = Read(target, ManifestType, true);
            Replace(target, brand, Read(target, BrandTypes, false));
            if (!SameResources(manifest, Read(target, ManifestType, true)) ||
                !SameResources(brand, Read(target, BrandTypes, true)))
                throw new InvalidDataException("Runtime branding or application manifest verification failed.");
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.Message);
            return 1;
        }
    }
}
