import { RacingKings } from 'https://esm.sh/chessops@0.15.1/variant';
import { parseFen } from 'https://esm.sh/chessops@0.15.1/fen';
import { makeSan } from 'https://esm.sh/chessops@0.15.1/san';
import { makeUci } from 'https://esm.sh/chessops@0.15.1/util';

const values={queen:9,rook:5,bishop:3,knight:3,king:0};
function evaluate(p){
 const outcome=p.outcome();
 if(outcome)return outcome.winner ? (outcome.winner==='white'?10000:-10000) : 0;
 let score=0;
 for(const color of ['white','black']){
  const sign=color==='white'?1:-1;
  for(const role of Object.keys(values)){
   for(const sq of p.board.pieces(color,role)){
    const rank=sq>>3, file=sq&7;
    score+=sign*(values[role]+(role==='king' ? rank*1.5+rank*rank*.22 : rank*.10));
   }
  }
 }
 return score;
}
function moves(p){
 const out=[];
 for(const from of p.board[p.turn]){
  for(const to of p.dests(from))out.push({from,to});
 }
 return out;
}
self.onmessage=({data})=>{
 try{
  const p=RacingKings.fromSetup(parseFen(data.fen).unwrap()).unwrap();
  const depth=Math.max(1,Math.min(4,Number(data.depth)||3));
  let nodes=0;
  function search(pos,d,alpha,beta){
   nodes++;
   const ev=evaluate(pos);
   if(d===0||Math.abs(ev)>=10000)return ev;
   const list=moves(pos);
   if(!list.length)return ev;
   const max=pos.turn==='white';let best=max?-Infinity:Infinity;
   for(const m of list){
    const next=pos.clone();next.play(m);
    const v=search(next,d-1,alpha,beta);
    if(max){best=Math.max(best,v);alpha=Math.max(alpha,best)}
    else{best=Math.min(best,v);beta=Math.min(beta,best)}
    if(beta<=alpha)break;
   }
   return best;
  }
  const max=p.turn==='white';let best=null;
  for(const m of moves(p)){
   const next=p.clone();next.play(m);
   const v=search(next,depth-1,-Infinity,Infinity);
   if(!best||(max?v>best.score:v<best.score))best={move:m,score:v};
  }
  self.postMessage({ok:true,san:best?makeSan(p,best.move):null,uci:best?makeUci(best.move):null,score:best?.score,nodes,depth});
 }catch(e){self.postMessage({ok:false,error:String(e.message||e)})}
};
