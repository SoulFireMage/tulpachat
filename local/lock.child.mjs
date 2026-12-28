/* Used by server.test.mjs: a second program writing to the same folder. */
import { Store } from './server.mjs';
const [, , dir, count] = process.argv, store = new Store(dir);
for (let i = 0; i < Number(count); i++) {
  store.commit('child', [{ op: 'msg.put', storyId: 's1', msg: { id: `c${process.pid}x${i}`, speaker: null, text: `${process.pid} ${i}`, ts: i } }]);
}
