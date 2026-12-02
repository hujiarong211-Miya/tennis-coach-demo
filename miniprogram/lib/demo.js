const { createService } = require('./service');
const { memoryStore } = require('./memory');
function seed() {
  const t = Date.now(), future = new Date(t + 86400000 * 2).toISOString().slice(0, 10) + 'T19:00:00+08:00';
  const past = new Date(t - 86400000).toISOString().slice(0, 10) + 'T18:00:00+08:00';
  return {
    students: { s1: { id: 's1', name: '林可', phone: '13800000001', level: '初级 · 2.0', goal: '稳定正反手，建立底线对拉', balance: 8 },
      s2: { id: 's2', name: '陈越', phone: '13800000002', level: '进阶 · 3.0', goal: '提升发球稳定性和移动能力', balance: 5.5 } },
    lessons: { l1: { id: 'l1', kind: 'private', studentId: 's1', title: '正手稳定性训练', start: future, location: '中心网球场 · 2号场', status: 'scheduled', note: '带上弹力带', content: '', feedback: '' },
      l2: { id: 'l2', kind: 'private', studentId: 's2', title: '发球与上网', start: past, location: '中心网球场 · 1号场', status: 'scheduled', note: '', content: '', feedback: '' } },
    groups: { g1: { id: 'g1', title: '周末底线对拉小班', start: future, location: '中心网球场 · 3号场', content: '动态热身、正反手对拉、步法练习与趣味比赛。适合有基础的成人学员。', price: 150, capacity: 4, count: 0, status: 'open' } },
    bookings: {}, ledger: { initial1: { id: 'initial1', studentId: 's1', amount: 8, balance: 8, reason: '初始购课', createdAt: t - 86400000 * 7 },
      initial2: { id: 'initial2', studentId: 's2', amount: 5.5, balance: 5.5, reason: '初始购课', createdAt: t - 86400000 * 7 } }
  };
}
let service;
function get() {
  if (!service) service = createService(memoryStore(wx.getStorageSync('tennis-coach-demo-v1') || seed(), data => wx.setStorageSync('tennis-coach-demo-v1', data)), ['demo-coach']);
  return service;
}
module.exports = { call(action, payload, publicView) { return get().call(publicView ? 'demo-visitor' : 'demo-coach', action, payload); } };
