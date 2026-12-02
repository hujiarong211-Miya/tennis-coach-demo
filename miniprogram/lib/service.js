// Portable deterministic identifier; also runs in the local preview runtime.
const id = (...parts) => {
  const value = JSON.stringify(parts);
  return [2166136261, 3339675911, 2246822507, 3266489909].map(seed => {
    let h = seed;
    for (let i = 0; i < value.length; i++) h = Math.imul(h ^ value.charCodeAt(i), 16777619);
    return (h >>> 0).toString(16).padStart(8, '0');
  }).join('');
};
const fail = message => { throw new Error(message); };
const text = (value, label, max = 1000) => {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) fail(`${label}不能为空，且不能超过${max}字`);
  return value.trim();
};
const optional = (v, max = 1000) => v == null || v === '' ? '' : text(v, '填写内容', max);
const number = (v, min, max, label) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max || Math.abs(Math.round(v * 100) - v * 100) > 1e-8) fail(`${label}格式不正确`);
  return v;
};
const startTime = v => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\+08:00$/.test(v) || !Number.isFinite(Date.parse(v))) fail('请选择有效的日期和时间');
  const normalized = new Date(Date.parse(v) + 8 * 3600000).toISOString().slice(0, 16);
  if (normalized !== v.slice(0, 16)) fail('日期不存在');
  return v;
};
function createService(store, coachIds, now = () => Date.now()) {
  const requireDoc = async (tx, table, key, label) => (await tx.get(table, key)) || fail(`${label}不存在`);
  async function call(openid, action, p = {}) {
    if (!openid) fail('请先登录');
    const coach = coachIds.includes(openid), accountId = id('account', openid);
    if (action === 'session') return { coach, accountId };
    if (action === 'publicGroup') {
      const g = await store.get('groups', p.id);
      if (!g) fail('团课不存在');
      const b = await store.get('bookings', id('booking', g.id, accountId));
      return { group: g, registered: b?.status === 'active' };
    }
    if (!coach && action !== 'book') fail('仅教练可访问管理功能');
    if (action === 'snapshot') {
      const [students, lessons, groups, ledger, bookings] = await Promise.all(
        ['students', 'lessons', 'groups', 'ledger', 'bookings'].map(t => store.list(t, {}))
      );
      return { coach, students, lessons, groups, ledger, bookings };
    }
    return store.transaction(async tx => {
      const timestamp = now();
      const write = async (table, value) => { await tx.set(table, value.id, value); return value; };
      if (action === 'student') {
        const key = p.id || id('student', text(p.opId, '操作编号', 100));
        const old = await tx.get('students', key);
        return write('students', { ...old, id: key, name: text(p.name, '姓名', 30), phone: optional(p.phone, 30),
          level: optional(p.level, 100), goal: optional(p.goal, 500), balance: old?.balance || 0 });
      }
      if (action === 'credit') {
        const s = await requireDoc(tx, 'students', p.studentId, '学生档案');
        const amount = number(p.amount, -10000, 10000, '课时');
        if (!amount || s.balance + amount < 0) fail('调整后课时不能为负数，调整值不能为零');
        const key = id('credit', text(p.opId, '操作编号', 100));
        const existing = await tx.get('ledger', key);
        if (existing) return existing;
        const balance = Math.round((s.balance + amount) * 100) / 100;
        await write('students', { ...s, balance });
        return write('ledger', { id: key, studentId: s.id, amount, balance, reason: text(p.reason, '变动原因', 200), createdAt: timestamp });
      }
      if (action === 'lesson') {
        const key = p.id || id('lesson', text(p.opId, '操作编号', 100));
        const old = await tx.get('lessons', key);
        if (old && old.status !== 'scheduled') fail('只能修改待上课程或日程');
        const kind = p.kind === 'personal' ? 'personal' : 'private';
        if (kind === 'private') await requireDoc(tx, 'students', p.studentId, '学生档案');
        return write('lessons', { id: key, kind, studentId: kind === 'private' ? p.studentId : '',
          title: text(p.title, '日程名称', 100), start: startTime(p.start), location: optional(p.location, 100),
          note: optional(p.note), status: 'scheduled', content: '', feedback: '', deducted: 0 });
      }
      if (action === 'complete') {
        const l = await requireDoc(tx, 'lessons', p.id, '课程');
        if (l.status !== 'scheduled' || l.kind !== 'private') fail('本课程已处理或不是私教课程');
        if (Date.parse(l.start) > timestamp) fail('课程尚未开始');
        const absent = p.absent === true;
        const amount = absent ? 0 : number(p.amount, 0, 100, '扣除课时');
        const s = await requireDoc(tx, 'students', l.studentId, '学生档案');
        if (amount > s.balance) fail('剩余课时不足，请先补充课时或修改本次扣课数量');
        const balance = Math.round((s.balance - amount) * 100) / 100;
        if (amount) {
          await write('students', { ...s, balance });
          await write('ledger', { id: id('deduct', l.id), studentId: s.id, lessonId: l.id, amount: -amount, balance,
            reason: l.title, createdAt: timestamp });
        }
        return write('lessons', { ...l, status: absent ? 'absent' : 'completed', deducted: amount,
          content: absent ? '' : text(p.content, '训练内容'), feedback: optional(p.feedback) });
      }
      if (action === 'cancelLesson') {
        const l = await requireDoc(tx, 'lessons', p.id, '日程');
        if (l.status !== 'scheduled') fail('只能取消待上课程或日程');
        return write('lessons', { ...l, status: 'cancelled' });
      }
      if (action === 'group') {
        const capacity = number(p.capacity, 1, 100, '人数上限');
        if (!Number.isInteger(capacity)) fail('人数必须为整数');
        const start = startTime(p.start);
        if (Date.parse(start) <= timestamp) fail('团课时间必须在将来');
        const key = id('group', text(p.opId, '操作编号', 100));
        const old = await tx.get('groups', key);
        if (old) return old;
        return write('groups', { id: key, title: text(p.title, '团课名称', 100), start, location: text(p.location, '地点', 100),
          content: text(p.content, '训练内容'), price: number(p.price, 0, 100000, '单次价格'), capacity, count: 0, status: 'open' });
      }
      if (action === 'book') {
        const name = text(p.name, '姓名', 30);
        const phone = text(p.phone, '手机号', 20);
        if (!/^1[3-9]\d{9}$/.test(phone)) fail('请输入有效的11位手机号');
        const g = await requireDoc(tx, 'groups', p.groupId, '团课');
        if (g.status !== 'open' || Date.parse(g.start) <= timestamp) fail('该团课已停止报名');
        const key = id('booking', g.id, accountId), old = await tx.get('bookings', key);
        if (old?.status === 'active') fail('你已经报名本场团课');
        if (g.count >= g.capacity) fail('本场团课已满员');
        await write('groups', { ...g, count: g.count + 1 });
        return write('bookings', { id: key, accountId, groupId: g.id, name, phone, status: 'active', feedback: '', attendance: 'pending', createdAt: timestamp });
      }
      if (action === 'cancelBooking') {
        const b = await requireDoc(tx, 'bookings', p.id, '报名记录');
        const g = await requireDoc(tx, 'groups', b.groupId, '团课');
        if (b.status !== 'active' || g.status !== 'open') fail('只能取消进行中的报名');
        await write('groups', { ...g, count: Math.max(0, g.count - 1) });
        return write('bookings', { ...b, status: 'cancelled' });
      }
      if (action === 'groupStatus') {
        const g = await requireDoc(tx, 'groups', p.id, '团课');
        if (g.status !== 'open') fail('团课已结束或已取消');
        if (!['completed', 'cancelled'].includes(p.status)) fail('状态不正确');
        if (p.status === 'completed' && Date.parse(g.start) > timestamp) fail('课程尚未开始');
        return write('groups', { ...g, status: p.status, content: p.status === 'completed' ? text(p.content, '训练内容') : g.content });
      }
      if (action === 'groupFeedback') {
        const b = await requireDoc(tx, 'bookings', p.id, '报名记录');
        const g = await requireDoc(tx, 'groups', b.groupId, '团课');
        if (g.status === 'cancelled' || b.status !== 'active' || Date.parse(g.start) > timestamp) fail('该报名当前不能填写反馈');
        if (!['attended', 'absent'].includes(p.attendance)) fail('请选择出勤情况');
        const studentId = p.studentId === 'unlinked' ? '' : p.studentId === undefined ? b.studentId || '' : p.studentId;
        if (studentId) await requireDoc(tx, 'students', studentId, '学生档案');
        return write('bookings', { ...b, studentId, attendance: p.attendance, feedback: optional(p.feedback) });
      }
      fail('不支持的操作');
    });
  }
  return { call };
}
module.exports = { createService, id };
