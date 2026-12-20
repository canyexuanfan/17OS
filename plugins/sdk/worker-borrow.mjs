import {randomBytes} from 'node:crypto'

// This module is bundled separately into each borrower. Only that worker may
// mint a request. A frame can invoke the same RPC but cannot see this map.
export function createBorrowWindow(callbackCapability,now=()=>performance.now()){
  const pending=new Map()
  return {
    async request(peer,ref,send){
      if(!peer?.packageId||!ref||pending.size>=32)throw Error('credential request unavailable')
      const nonce=randomBytes(24).toString('hex')
      pending.set(nonce,{owner:peer.packageId,ref,expires:now()+15000})
      try{
        return await send({version:1,nonce})
      }finally{
        pending.delete(nonce)
      }
    },
    confirm(caller,check){
      if(caller?.kind!=='peer'||caller.capability!==callbackCapability||check?.version!==1)return false
      const entry=pending.get(check.nonce)
      if(!entry||entry.owner!==caller.packageId||entry.ref!==check.ref)return false
      pending.delete(check.nonce)
      return now()<entry.expires
    },
  }
}
