export const baseCase=(caseId='fixture-a',revision=1)=>({
 caseId,revision,horizon:6,notice:2,
 reviewers:[{id:'alice',skills:['finance'],available:[0,1,2,3,4,5]},
 {id:'bob',skills:['compliance'],available:[0,1,2,3,4,5]}],
 drafts:[{id:'a',skill:'finance',correctionSkill:'finance',reviewBy:1,correctionBy:5,priority:1,authority:'ALLOW'}],
 worlds:[{id:'clear',corrections:{}},{id:'late',corrections:{a:1}}],reserved:[]
});
export const multiCase=()=>({
 ...baseCase('multi-review',1),
 drafts:[
 {id:'a',skill:'finance',correctionSkill:'finance',reviewBy:2,correctionBy:4,priority:3,authority:'ALLOW'},
 {id:'b',skill:'compliance',correctionSkill:'compliance',reviewBy:2,correctionBy:4,priority:2,authority:'ALLOW'},
 {id:'c',skill:'finance',correctionSkill:'compliance',reviewBy:2,correctionBy:4,priority:1,authority:'ALLOW'}],
 worlds:[{id:'clear',corrections:{}},{id:'finance-change',corrections:{a:2}},
 {id:'cross-team-change',corrections:{b:1,c:1}},{id:'joint-change',corrections:{a:1,b:1,c:1}}],
 reviewers:[{id:'alice',skills:['finance'],available:[0,1,2,3,4]},
 {id:'bob',skills:['compliance'],available:[0,1,2,3,4]}]
});
