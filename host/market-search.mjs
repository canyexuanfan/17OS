import {utilityProcess} from 'electron'
import {fileURLToPath} from 'node:url'

// Only this bundled implementation receives the signed market's catalogue projection.
export class MarketSearch {
  #worker
  #pending
  constructor(serviceName='17 OS Market Search'){this.serviceName=serviceName}
  search(ids,query){
    if(this.#pending)throw Error('market search is busy')
    const waitingForStart=!this.#worker?.pid
    const worker=this.#worker??this.#start()
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>this.close('market search timed out'),waitingForStart?8000:3000)
      this.#pending={resolve,reject,timer}
      try{worker.postMessage({ids,query})}
      catch{this.close('market search process is unavailable')}
    })
  }
  #start(){
    const worker=utilityProcess.fork(fileURLToPath(new URL('./market-search-worker.cjs',import.meta.url)),
      [],{serviceName:this.serviceName,stdio:'ignore',env:{}})
    this.#worker=worker
    worker.on('message',message=>{
      if(this.#worker!==worker||!this.#pending)return
      const {resolve,timer}=this.#pending
      this.#pending=undefined
      clearTimeout(timer)
      resolve(message)
    })
    worker.once('exit',()=>{if(this.#worker===worker)this.close('market search process exited')})
    return worker
  }
  close(message='market search released'){
    const worker=this.#worker
    this.#worker=undefined
    if(this.#pending){
      clearTimeout(this.#pending.timer)
      this.#pending.reject(Error(message))
      this.#pending=undefined
    }
    worker?.kill()
  }
}
