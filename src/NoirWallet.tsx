import {useState} from 'react'
import {ArrowUpRight, Wallet} from 'lucide-react'
import {Button, Notice} from './ui'

// Ask once for a receiving destination. The signer remains responsible for
// canonical decoding, network, receiver and operator-policy checks at redemption.
export function NoirWallet({useAddress}:{useAddress?:(value:string)=>void}){
  const [candidate,setCandidate]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [warning,setWarning]=useState(false)
  const [missing,setMissing]=useState(false)
  async function choose(){
    if(busy)return
    setMissing(false)
    setError('')
    setWarning(false)
    setBusy(true)
    try{
      const {getZcashProvider,ZcashClient}=await import('@noir-wallet/sdk/chains/zcash')
      const provider=getZcashProvider()
      if(!provider){setMissing(true);return}
      const client=new ZcashClient(provider)
      const account=await client.connect()
      if(!account)throw Error()
      try{await client.disconnect()}catch{setWarning(true)}
      if(typeof account.shielded!=='string'||!/^utest1[02-9ac-hj-np-z]{20,2042}$/.test(account.shielded)){
        setError('This wallet did not return a testnet address. Select Testnet Mode in Developer Settings and try again.')
        return
      }
      setCandidate(account.shielded)
    }catch(e){
      setError(e instanceof Error&&/no Zcash account/i.test(e.message)
        ?'The active wallet has no Zcash account. Create a testnet Zcash account in Noir Wallet first.'
        :'No account was connected. Unlock Noir Wallet and approve one testnet Zcash account to continue.')
    }
    finally{setBusy(false)}
  }
  return <div className="wc-noir stack">
    {warning&&<Notice>Automatic disconnection could not be confirmed. Revoke access in Noir Wallet.</Notice>}
    {candidate?<div className="stack">
      <h2>Check your receiving address</h2>
      <p>Compare this address with Noir Wallet. Reusing it can link payments in Treasury.</p>
      <code className="wc-address">{candidate}</code>
      {useAddress&&<Button onClick={()=>{useAddress(candidate);setCandidate('')}}>Use this address</Button>}
      <button className="link" onClick={()=>setCandidate('')}>Clear address</button>
    </div>:<>
      <p>In Noir Wallet V2, choose Testnet Mode in Developer Settings. Approve one disposable account.</p>
      <Button busy={busy} onClick={choose}><Wallet/>Connect Noir Wallet</Button>
      <p className="wc-disclosure">Noir may share multiple addresses. This page takes only the primary shielded address and then requests disconnection.</p>
      {missing&&<Notice>Noir Wallet wasn’t detected. Enable site access in your desktop browser, then reload. <a href="https://docs.zknoir.com/noir-sdk-integration/" target="_blank" rel="noopener noreferrer">Extension setup <ArrowUpRight size={14}/></a></Notice>}
      {error&&<Notice kind="error">{error}</Notice>}
    </>}
  </div>
}
