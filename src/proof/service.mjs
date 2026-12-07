export {inspectPixels,compareReceived,edgeEnergy,seamPairs} from './inspect.mjs';
import {inspectPixels,compareReceived,edgeEnergy,seamPairs} from './inspect.mjs';
import {verifyReplay} from '../canvas/service.mjs';
export function certify(raw){const state=verifyReplay(raw);return {...inspectPixels(state.image,state.owners,state.sources,state.streams),energy:edgeEnergy(state.image),seams:seamPairs(state.owners,state.width,state.height)};}
export function receive(raw,image){const state=verifyReplay(raw),origin=certify(state),actual=compareReceived(state.image,image);return {status:origin.status==='reject'||actual.status==='reject'?'reject':origin.status,origin,actual};}
export function proofCSV(report){return ['x,y,reason',...(report.errors??report.actual?.errors??[]).map(r=>`${r.x},${r.y},${r.reason??'pixel-mismatch'}`)].join('\n')+'\n';}
export function firstFailure(report){return report.errors?.[0]??report.actual?.errors?.[0]??null;}
export function requireComplete(report){if(report.status!=='accept')throw Error('Complete supported pixels required.');return report;}
export function safeToExport(raw){const report=certify(raw);return {allowed:report.status!=='reject',complete:report.status==='accept',report};}
