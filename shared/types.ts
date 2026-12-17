export type Mode = 'sandbox' | 'testnet'
export type EvidenceReceipt = {
 scope:'application'|'wallet'; network:'Zcash public testnet'; txid:string; height:number
 receiverMemoMatched:boolean; acknowledged:boolean|null; consensusBranchId?:string
}
export type Evidence = {receipts:EvidenceReceipt[]}
export type Policy = {
 id:string; title:string; reward:number; capacity:number; memoTest:boolean; publicKey:JsonWebKey
 claimOpens:number; claimExpires:number; example:boolean
}
export type Question = {id:string; type:'text'|'rating'|'choice'; prompt:string; options?:string[]; required:boolean}
export type Setup = {
 title:string; intro:string; task:string; questions:Question[]; capacity:number; reward:number
 memoTest:boolean; closes:number; claimOpens:number; claimExpires:number
}
export type Answers = Record<string,string>
export type Stats = {claimed:number;submitted:number;confirmed:number;acknowledged:number}
export type Study = Setup & {
 id:string; status:'open'|'closed'; example:boolean; created:number
 responses:number; invited:number; stats:Stats
}
export type Message = {from:'participant'|'researcher';text:string}
export type Thread = {id:string;answers:Answers;messages:Message[]}
export type Session = Setup & {id:string;publicKey:JsonWebKey;example:boolean}
export type Pass = {policy:string;ticket:{message:string;signature:string}}
export type PaymentState = 'queued'|'processing'|'review'|'submitted'|'confirmed'|'failed'
export type Payment = {
 id:string;policy:string;title:string;amount:number;address:string;state:PaymentState
 txid:string|null; height:number|null; acknowledged:boolean; memoTest:boolean; issue:string|null
}
export type Fund = Omit<Policy,'publicKey'> & Stats & {closed:boolean}
export type Treasury = {
 balance:number|null; funds:Fund[];payments:Payment[];mode:Mode
}
export type Env = {role:'research'|'treasury'; mode:Mode;researchUrl:string;treasuryUrl:string;admin:boolean}
