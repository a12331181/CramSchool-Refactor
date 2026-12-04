const {parseProposal,preciseTime}=require('./clockCorrection')
// Full-day intervals, entered by the employee; no scheduled time is inferred.
function intervalProposal(text,day){
 if(typeof text!=='string'||text.length>1500)return null
 const lines=text.trim().split(/\r?\n/)
 if(lines.length>24)return null
 const events=[]
 for(const line of lines){
  const match=/^(\d{2}:\d{2}(?::\d{2}(?:\.\d{3})?)?)\s*-\s*(\d{2}:\d{2}(?::\d{2}(?:\.\d{3})?)?)$/.exec(line.trim())
  if(!match)return null
  events.push(`clock_in ${match[1]}`,`clock_out ${match[2]}`)
 }
 const proposal=events.join('\n')
 return parseProposal(proposal,day)?proposal:null
}
const intervalText=intervals=>intervals.map(r=>`${preciseTime(r.startAt).slice(11)} - ${preciseTime(r.endAt).slice(11)}`).join('\n')
module.exports={intervalProposal,intervalText}
