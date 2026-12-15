import {networkInterfaces} from 'node:os';
import {isIPv4} from 'node:net';

export const localPeer=address=>['127.0.0.1','::1','::ffff:127.0.0.1'].includes(address);

export function privateIpv4(address){
  address=address?.replace(/^::ffff:/,'');
  if(!isIPv4(address)) return false;
  const [first,second]=address.split('.').map(Number);
  return first===10||first===192&&second===168||first===172&&second>=16&&second<=31;
}

export function localAddresses(){
  const addresses=new Set();
  let available;
  try{available=networkInterfaces();}
  catch{return [];}
  const interfaces=Object.entries(available).sort(([a],[b])=>
    Number(/virtual|vethernet|docker|vmware|vpn|wsl/i.test(a))-Number(/virtual|vethernet|docker|vmware|vpn|wsl/i.test(b)));
  for(const [,records] of interfaces){
    for(const entry of records||[]) if(!entry.internal&&privateIpv4(entry.address)) addresses.add(entry.address);
  }
  return [...addresses];
}

export function desktopNetwork(env,port,enumerate=localAddresses){
  const enabled=env.TESTGO_LAN!=='false';
  let current=[],cachedAt=0;
  function addresses(){
    if(Date.now()-cachedAt>2000){
      current=enumerate();
      cachedAt=Date.now();
    }
    return current;
  }
  return {
    enabled,
    host:enabled?'0.0.0.0':env.HOST||'127.0.0.1',
    addresses:()=>enabled?addresses().map(address=>'http://'+address+':'+port):[],
    allows(req){
      const peer=req.socket.remoteAddress;
      if(!localPeer(peer)&&(!enabled||!privateIpv4(peer))) return false;
      const host=req.headers.host;
      const names=['localhost','127.0.0.1','[::1]',...(enabled?addresses():[])];
      return names.some(name=>host===name+':'+port||port===80&&host===name);
    }
  };
}
