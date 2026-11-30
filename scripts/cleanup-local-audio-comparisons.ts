import {cleanLocalAudioComparisons} from '../lib/server/local-audio-comparison';

// The local launchd job supplies the private directory; this is never an HTTP endpoint.
const root=process.argv[2];
if(!root)process.exitCode=1;
else await cleanLocalAudioComparisons(root).catch(()=>{console.error('Local audio cleanup could not complete.');process.exitCode=1;});
