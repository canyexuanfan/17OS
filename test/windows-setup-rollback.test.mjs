import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdir,mkdtemp,readFile,realpath,rm,writeFile} from 'node:fs/promises'
import {dirname,join,resolve} from 'node:path'
import test from 'node:test'
import {promisify} from 'node:util'

const exec=promisify(execFile)
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')

test('Windows transaction retains one intact program and restores it without changing user data',
  {skip:process.platform!=='win32',timeout:60000},async()=>{
    const tmp=resolve('.workspace','tmp')
    await mkdir(tmp,{recursive:true})
    assert.equal(await realpath(tmp),tmp)
    const work=await mkdtemp(join(tmp,'setup-rollback-'))
    try{
      const env={...process.env,TMP:work,TEMP:work,TMPDIR:work}
      const options={cwd:work,env,windowsHide:true,timeout:15000}
      const framework=join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319')
      const target=join(work,'DesktopSetupTransaction.exe')
      await exec(join(framework,'csc.exe'),['/nologo','/noconfig','/warnaserror','/platform:x64','/optimize+',
        '/reference:'+join(framework,'System.dll'),'/reference:'+join(framework,'System.Core.dll'),'/out:'+target,
        ...['DesktopSetupTransaction.cs','DesktopSetupShortcuts.cs'].map(file=>resolve('packaging','windows',file))],options)
      const root=join(work,'17 OS'), recovered=join(work,'17 OS.rollback','program','17OS.exe')
      const active=join(root,'17OS.exe'), data=join(root,'.workspace','fixture-data.txt')
      async function stage(version){
        const path=join(work,'stage-'+version), bytes=Buffer.from(version)
        await mkdir(path)
        await writeFile(join(path,'17OS.exe'),bytes)
        await writeFile(join(path,'Uninstall.exe'),'uninstall fixture')
        await writeFile(join(path,'desktop-install.tsv'),
          'shiqi-desktop-install-v1\t'+version+'\n'+hash(bytes)+'\t'+bytes.length+'\t17OS.exe\n')
        return path
      }
      const run=(action,...args)=>exec(target,[action,root,...args],options)
      const install=async version=>run('install',await stage(version))
      await run('check')
      await install('0.1.15')
      await mkdir(dirname(data))
      await writeFile(data,'settings and plugin fixture')
      await install('0.1.16')
      assert.equal(await readFile(active,'utf8'),'0.1.16')
      assert.equal(await readFile(recovered,'utf8'),'0.1.15')

      await writeFile(recovered,'tampered')
      await assert.rejects(run('restore-previous'),error=>error.code===10)
      assert.equal(await readFile(active,'utf8'),'0.1.16')
      await writeFile(recovered,'0.1.15')
      assert.equal((await run('restore-previous')).stdout,'0.1.15')
      assert.equal(await readFile(active,'utf8'),'0.1.15')
      await assert.rejects(readFile(recovered),{code:'ENOENT'})
      await assert.rejects(run('restore-previous'),error=>error.code===10)
      assert.equal(await readFile(data,'utf8'),'settings and plugin fixture')

      await install('0.1.17')
      await install('0.1.18')
      assert.equal(await readFile(recovered,'utf8'),'0.1.17')
      await assert.rejects(install('0.1.14'),error=>error.code===10)
      assert.equal(await readFile(active,'utf8'),'0.1.18')
      await run('uninstall')
      await assert.rejects(readFile(active),{code:'ENOENT'})
      await assert.rejects(readFile(recovered),{code:'ENOENT'})
      assert.equal(await readFile(data,'utf8'),'settings and plugin fixture')

      // Verify DesktopSetupShortcuts resolves the packaged icon under runtime/resources/app/host/assets/desktop-mark.ico
      // and upgrades legacy shortcut icons cleanly without touching user profile folders.
      const shortcutProbe=join(work,'ShortcutProbe.cs'), shortcutExe=join(work,'ShortcutProbe.exe')
      await writeFile(shortcutProbe,[
        'using System;',
        'using System.IO;',
        'internal static class ShortcutProbe {',
        '  [STAThread]',
        '  private static int Main(string[] a) {',
        '    string root = a[0], desk = Path.Combine(a[1], "17 OS.lnk"), menu = Path.Combine(a[2], "17 OS", "17 OS.lnk");',
        '    string exe = Path.Combine(root, "17OS.exe");',
        '    string icon = DesktopSetupShortcuts.ProductIcon(exe);',
        '    string expected = Path.Combine(root, "runtime", "resources", "app", "host", "assets", "desktop-mark.ico");',
        '    if (!String.Equals(icon, expected, StringComparison.OrdinalIgnoreCase)) return 41;',
        '    try { DesktopSetupShortcuts.ApplyChoices(desk, menu, exe, 3, false); return 42; } catch (IOException) {}',
        '    Directory.CreateDirectory(Path.GetDirectoryName(icon));',
        '    File.WriteAllBytes(exe, new byte[] { 0x4d, 0x5a });',
        '    File.Copy(a[3], icon, true);',
        '    DesktopSetupShortcuts.ApplyChoices(desk, menu, exe, 3, false);',
        '    if (!File.Exists(desk) || !File.Exists(menu)) return 43;',
        '    if (DesktopSetupShortcuts.Read(desk, exe, false) != DesktopSetupShortcuts.State.Owned) return 44;',
        '    if (DesktopSetupShortcuts.Read(menu, exe, false) != DesktopSetupShortcuts.State.Owned) return 45;',
        '    DesktopSetupShortcuts.ApplyChoices(desk, menu, exe, 0, false);',
        '    if (File.Exists(desk) || File.Exists(menu)) return 46;',
        '    return 0;',
        '  }',
        '}',
      ].join('\r\n'))
      await exec(join(framework,'csc.exe'),['/nologo','/noconfig','/warnaserror','/platform:x64','/optimize+',
        '/reference:'+join(framework,'System.dll'),'/reference:'+join(framework,'System.Core.dll'),'/out:'+shortcutExe,
        shortcutProbe,resolve('packaging','windows','DesktopSetupShortcuts.cs')],options)
      await exec(shortcutExe,[join(work,'shortcut-app'),join(work,'desk'),join(work,'menu'),
        resolve('host','assets','desktop-mark.ico')],options)
    }finally{
      assert.equal(await realpath(work),work)
      assert.equal(dirname(work),tmp)
      await rm(work,{recursive:true,force:true})
    }
  })
