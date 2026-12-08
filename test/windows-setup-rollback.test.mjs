import assert from 'node:assert/strict'
import {execFile,spawn} from 'node:child_process'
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

      // Verify write-storage-root writes UTF-8 pointer without BOM, records previous root, and rejects overlapping program/data roots.
      const ptr=join(work,'localappdata','17OS','storage-root.txt')
      const prevPtr=join(work,'localappdata','17OS','storage-prev-root.txt')
      const validData=join(work,'17 OS Data')
      const nextData=join(work,'17 OS Data 2')
      await run('write-storage-root',ptr,validData)
      assert.equal(await readFile(ptr,'utf8'),validData+'\n')
      await run('write-storage-root',ptr,nextData,validData)
      assert.equal(await readFile(ptr,'utf8'),nextData+'\n')
      assert.equal(await readFile(prevPtr,'utf8'),validData+'\n')
      await assert.rejects(run('write-storage-root',ptr,root),error=>error.code===10)
      await assert.rejects(run('write-storage-root',ptr,join(root,'subdata')),error=>error.code===10)
      assert.equal(await readFile(ptr,'utf8'),nextData+'\n')

      // Verify stop-owned terminates a live running 17OS.exe inside root so in-place upgrade succeeds while app was running.
      const dummySrc=join(work,'Dummy17OS.cs'), dummyBuilt=join(work,'Dummy17OS.exe')
      await writeFile(dummySrc,'using System.Threading; internal static class P { static void Main() { Thread.Sleep(30000); } }')
      await exec(join(framework,'csc.exe'),['/nologo','/noconfig','/warnaserror','/platform:x64','/optimize+','/out:'+dummyBuilt,dummySrc],options)
      const dummyBytes=await readFile(dummyBuilt)
      const stageRunning=join(work,'stage-0.1.19')
      await mkdir(stageRunning)
      await writeFile(join(stageRunning,'17OS.exe'),dummyBytes)
      await writeFile(join(stageRunning,'Uninstall.exe'),'uninstall fixture')
      await writeFile(join(stageRunning,'desktop-install.tsv'),
        'shiqi-desktop-install-v1\t0.1.19\n'+hash(dummyBytes)+'\t'+dummyBytes.length+'\t17OS.exe\n')
      await run('install',stageRunning)
      const liveChild=spawn(active,[],{cwd:root,windowsHide:true,stdio:'ignore'})
      try{
        await new Promise(r=>setTimeout(r,250))
        await assert.rejects(run('check'),error=>error.code===11)
        await run('stop-owned')
        await run('check')
        await install('0.1.20')
        assert.equal(await readFile(active,'utf8'),'0.1.20')
        assert.equal(await readFile(data,'utf8'),'settings and plugin fixture')
      }finally{
        try{liveChild.kill()}catch{}
      }
      await run('uninstall')
    }finally{
      assert.equal(await realpath(work),work)
      assert.equal(dirname(work),tmp)
      await rm(work,{recursive:true,force:true})
    }
  })
