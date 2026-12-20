import {useEffect, useRef, useState} from 'react'
import {ArrowLeft, ArrowRight, Check, Link2, Unplug, Wallet} from 'lucide-react'
import type {Env} from '../shared/types'
import {Button, Notice} from './ui'
import {NoirWallet} from './NoirWallet'
import './walletConnection.css'

export function canPair(env:Env) {
  const expected='http://127.0.0.1:'+(env.mode==='testnet'?'4332':'4322')
  const allowed=env.treasuryUrl===expected || (env.mode==='testnet'&&env.treasuryUrl==='http://localhost:4332')
  return env.role==='treasury' && allowed && location.origin===env.treasuryUrl
}

// Local receive-only pairing. Never include a ticket, role key, receipt or study ID.
// The returned string is a proposed destination. Native validation still runs on redeem.
function NativePair({env,onAddress}:{env:Env,onAddress?:(address:string)=>void}) {
  const [code,setCode]=useState('')
  const [candidate,setCandidate]=useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const pending=useRef<AbortController|null>(null)
  useEffect(()=>()=>pending.current?.abort(),[])
  const check=env.mode==='sandbox' || !onAddress
  if(!canPair(env))return null
  async function pair(){
    if(!canPair(env)||pending.current||!/^\d{8}$/.test(code))return
    const request=new AbortController()
    pending.current=request
    setBusy(true)
    setError('')
    setCode('')
    const timer=setTimeout(()=>request.abort(),6000)
    try{
      const reply=await fetch('http://127.0.0.1:4387/receive',{
        method:'POST',mode:'cors',cache:'no-store',credentials:'omit',redirect:'error',
        referrerPolicy:'no-referrer',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({code}),signal:request.signal
      })
      if(!reply.ok){
        setError('Check the code in your wallet terminal. Start the connector again if it expired.')
        return
      }
      const data=await reply.json()
      if(!data||typeof data.address!=='string'||Object.keys(data).length!==1||
        !/^utest1[02-9ac-hj-np-z]{20,2042}$/.test(data.address)){
        setError('The connector did not return a Zcash testnet receiving address.')
        return
      }
      setCandidate(data.address)
    }catch{
      setError('Couldn’t reach your local wallet. Run the connector on this computer and use a new code.')
    }finally{
      clearTimeout(timer)
      pending.current=null
      setBusy(false)
    }
  }
  return <section className="wc-pair">
    {candidate?<div className="stack">
      <h2><Check/>Receiver connected</h2>
      <p>Compare the entire address with the one in your wallet terminal. If anything differs, disconnect.</p>
      <code className="wc-address">{candidate}</code>
      {!check&&<Button onClick={()=>{onAddress?.(candidate);setCandidate('')}}>Use this address</Button>}
      <button className="link" onClick={()=>setCandidate('')}><Unplug size={17}/>Disconnect</button>
    </div>:<>
      <h2><Wallet/>Connect TAZ wallet</h2>
      <p>Use the eight-digit code from the TAZ receiver on this computer. Only its receiving address is requested.</p>
      <details>
        <summary>How to get a code</summary>
        <p>In your own TAZ wallet folder, run the connector from your copy of Unpaired. Replace the path below with its full location.</p>
        <code className="wc-command">node /path/to/unpaired/tools/taz/connect.mjs{env.treasuryUrl==='http://127.0.0.1:4332'?'':' --origin '+env.treasuryUrl}</code>
        <p>Use an initialized testnet receiver. The code expires after three minutes and works once. Never enter a seed phrase or private key.</p>
      </details>
      <form onSubmit={e=>{e.preventDefault();void pair()}}>
        <label className="field">Pairing code<input inputMode="numeric" type="text" autoComplete="off" spellCheck={false} placeholder="00000000" value={code} maxLength={8} onChange={e=>setCode(e.target.value.replace(/[^0-9]/g,''))}/></label>
        <Button busy={busy} disabled={code.length!==8} type="submit"><Link2/>Connect</Button>
      </form>
      {error&&<Notice kind="error">{error}</Notice>}
    </>}
  </section>
}

export function WalletConnection({env,onAddress}:{env:Env,onAddress?:(address:string)=>void}){
  if(env.role!=='treasury'||env.treasuryUrl!==location.origin)return null
  const direct=env.mode==='testnet'&&(location.protocol==='https:'||location.hostname==='localhost')
  return <div className="wc-options stack">
    {direct?<NoirWallet useAddress={onAddress}/>:
      env.mode==='sandbox'&&canPair(env)&&env.researchUrl==='http://127.0.0.1:4321'?
        <section className="wc-noir stack">
          <h2>Browser extension</h2>
          <p>Choose a testnet Zcash account in Noir Wallet. This opens a separate page with no access to study responses or claims.</p>
          <a className="ui-btn ui-ink" href="http://localhost:4322/wallet" rel="noreferrer"><Wallet/>Connect Noir Wallet <ArrowRight/></a>
        </section>:
        <p>For the Noir Wallet extension, ask the operator to enable the localhost testnet origin or private HTTPS.</p>}
    {canPair(env)&&<details className="wc-native">
      <summary>Use a local TAZ receiver</summary>
      <NativePair env={env} onAddress={onAddress}/>
    </details>}
  </div>
}

export function WalletCheck({env}:{env:Env}){
  return <div className="wc-check stack">
    <a className="link" href="#inbox"><ArrowLeft size={17}/>My receipts</a>
    <h1>Connect a wallet</h1>
    <p>Check a Zcash testnet receiving address. No balance, payment or spending key is requested.</p>
    <WalletConnection env={env}/>
    <p>{env.mode==='sandbox'?'Sandbox tickets work only with simulated wallets. To receive test coins, use an invitation issued on testnet.':'To collect test coins, open a testnet reward ticket and connect there.'}</p>
  </div>
}
