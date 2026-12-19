// Local integration fixture for the Relay repository. No email leaves the test.
import {application} from '../../server.mjs'
import {createServer} from 'node:https'
import {readFileSync,writeFileSync} from 'node:fs'
const {app}=application({path:':memory:',origin:'https://127.0.0.1:3955',
 deliver:async (_,subject,text)=>{
  if(subject.includes('Sign in'))writeFileSync('/tmp/relay-code',text.match(/\d{8}/)[0],{mode:0o600})
 }})
createServer({cert:readFileSync('/certs/test.crt'),key:readFileSync('/certs/test.key')},app).listen(3955,'127.0.0.1',()=>writeFileSync('/tmp/listening','ready'))
