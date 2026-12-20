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
 memoTest:boolean; delayTotals?:boolean; closes:number; claimOpens:number; claimExpires:number
 round?:{previousId:string; changeNote:string}
}
export type Round = {projectId:string; ordinal:number; previousId:string|null; changeNote:string|null; nextId:string|null}
export type Answers = Record<string,string>
export type Stats = {claimed:number;submitted:number;confirmed:number;acknowledged:number}
export type Study = Omit<Setup,'round'> & {
 id:string; status:'open'|'closed'; example:boolean; created:number
 responses:number; invited:number; stats:Stats|null; round:Round
 replies?:number // Studies list only. Threads ending with a participant reply, excluding declines.
}
export type Count = {count:number; total:number}
export type Metric = {questionId:string; values:string[]} | Count
export type Quote = {threadId:string; text:string}
export type FindingStatus = 'open'|'addressed'|'verified'|'persists'
export type ReviewGroup = {responses:number;memo:{confirmed:number;acknowledged:number}|null}
export type Review = {revision:number;reason:string;previous:ReviewGroup;current:ReviewGroup}
export type Finding = {
 id:string; statement:string; quotes:Quote[]; metric:Metric|null; status:FindingStatus; changeNote:string|null
 check:{roundId:string; outcome:'verified'|'persists'|'inconclusive'; count:number|null; total:number|null; at:number; review?:(Review & {baseline:Count|null})}|null
 revision:number; created:number; updated:number; measure:Count|null
}
export type Summary = {answered:number; skipped:number; counts?:{value:string;count:number}[]; average?:number|null}
export type RoundBrief = Pick<Study,'id'|'title'|'status'|'created'|'closes'|'capacity'|'invited'|'responses'|'example'> & {ordinal:number}
export type RoundCompare = {
 previous:RoundBrief; current:RoundBrief; changeNote:string
 questions:{id:string; type:Question['type']; prompt:string; previousPrompt:string|null; options:string[]|null; before:Summary|null; after:Summary|null}[]
 findings:(Finding & {before:Count|null; after:Count|null})[]
 later:Finding[]
}
export type Message = {
 from:'participant'|'researcher'; text:string
 decision?:'changed'|'kept'; question?:string; declined?:true
}
export type Conversation = Pick<Setup,'title'|'task'|'questions'> & {answers:Answers;messages:Message[]}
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
