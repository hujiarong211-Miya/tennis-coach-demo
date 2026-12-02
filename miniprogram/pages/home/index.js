const api = require('../../lib/api');
const config = require('../../config');
const labels = { scheduled: '待上课', completed: '已完成', absent: '缺席 · 不扣课', cancelled: '已取消', open: '报名中', attended: '已出勤', pending: '待记录' };
const fmt = start => start ? start.slice(0, 16).replace('T', ' ') : '';
const opId = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;
Page({
  data: { demo: config.demo, loading: true, busy: false, tab: 'home', tabs: [{ id: 'home', name: '总览', icon: '◉' }, { id: 'agenda', name: '日程', icon: '▦' }, { id: 'students', name: '学生', icon: '◎' }, { id: 'groups', name: '团课', icon: '◷' }], students: [], lessons: [], groups: [], ledger: [], bookings: [], modal: null, form: null, error: '', publicView: false, dateLabel: '', archiveTab: 'records', records: [] },
  onLoad(options) {
    this.groupId = options.groupId || '';
    this.setData({ publicView: !!this.groupId, tab: options.tab === 'records' ? 'students' : this.data.tabs.some(t => t.id === options.tab) ? options.tab : 'home' });
    this.refresh();
  },
  onShow() { if (this.ready) this.refresh(); },
  async onPullDownRefresh() { await this.refresh(); wx.stopPullDownRefresh(); },
  async refresh() {
    this.setData({ loading: true, error: '' });
    try {
      if (this.groupId) {
        const result = await api.call('publicGroup', { id: this.groupId }, true);
        const g = this.decorateGroup(result.group);
        this.setData({ publicGroup: g, registered: result.registered });
      } else {
        const session = await api.call('session');
        if (!session.coach) { this.setData({ denied: true }); return; }
        const r = await api.call('snapshot');
        const students = r.students.map(s => ({ ...s, initial: s.name.slice(0, 1) }));
        const names = Object.fromEntries(students.map(s => [s.id, s.name]));
        const lessons = r.lessons.map(l => ({ ...l, when: fmt(l.start), studentName: names[l.studentId] || '个人安排', state: labels[l.status] })).sort((a, b) => a.start.localeCompare(b.start));
        const groups = r.groups.map(g => this.decorateGroup(g)).sort((a, b) => b.start.localeCompare(a.start));
        const ledger = r.ledger.map(l => ({ ...l, date: new Date(l.createdAt).toLocaleDateString(), signed: l.amount > 0 ? `+${l.amount}` : `${l.amount}` })).sort((a, b) => b.createdAt - a.createdAt);
        const bookings = r.bookings.map(b => ({ ...b, state: b.status === 'cancelled' || groups.find(g => g.id === b.groupId)?.status === 'cancelled' ? '已取消' : labels[b.attendance] }));
        const records = [
          ...lessons.filter(l => l.kind === 'private' && ['completed', 'absent'].includes(l.status)).map(l => ({ ...l, recordKind: 'lesson', kindLabel: '私教', title: `${l.studentName} · ${l.title}`, deductionLabel: l.status === 'absent' ? '缺席，本次不扣课' : `本次扣除 ${l.deducted} 节` })),
          ...bookings.filter(b => b.studentId && b.status === 'active').map(b => {
            const g = groups.find(g => g.id === b.groupId);
            if (!g || g.status === 'cancelled' || (g.status !== 'completed' && b.attendance === 'pending' && !b.feedback)) return null;
            return { id: b.id, bookingId: b.id, groupId: g.id, studentId: b.studentId, start: g.start, when: g.when, location: g.location, title: g.title, content: g.content, feedback: b.feedback, state: b.state, status: b.attendance, recordKind: 'group', kindLabel: '团课', deductionLabel: '团课单次收费 · 不扣私教课时' };
          }).filter(Boolean)
        ].sort((a, b) => b.start.localeCompare(a.start));
        const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
        this.setData({ ...r, students, lessons, groups, ledger, bookings, records, todayLessons: lessons.filter(l => l.start.startsWith(today) && l.status === 'scheduled'),
          upcoming: lessons.filter(l => l.status === 'scheduled').slice(0, 5), activeGroups: groups.filter(g => g.status === 'open').length,
          totalHours: Math.round(students.reduce((n, s) => n + s.balance, 0) * 100) / 100, dateLabel: today.replace(/-/g, '.'), denied: false });
        this.reopenDetail();
      }
      this.ready = true;
    } catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ loading: false }); }
  },
  decorateGroup(g) { return { ...g, when: fmt(g.start), remaining: Math.max(0, g.capacity - g.count), state: labels[g.status], canBook: g.status === 'open' && Date.parse(g.start) > Date.now() && g.count < g.capacity, full: g.count >= g.capacity }; },
  setTab(e) { this.setData({ tab: e.currentTarget.dataset.id }); },
  setArchiveTab(e) { this.setData({ archiveTab: e.currentTarget.dataset.mode }); },
  writeRecord(e) {
    const { kind, id } = e.currentTarget.dataset;
    this.launch({ currentTarget: { dataset: kind === 'group' ? { action: 'feedback', id } : { action: 'complete', lessonId: id } } });
  },
  retry() { this.refresh(); },
  closeDetail() { this.setData({ modal: null }); },
  closeForm() { if (!this.data.busy) this.setData({ form: null }); },
  noop() {},
  openDetail(e) {
    if (e.currentTarget.dataset.kind === 'student') this.setData({ archiveTab: 'records' });
    this.detail(e.currentTarget.dataset.kind, e.currentTarget.dataset.id);
  },
  detail(kind, key) {
    const d = this.data;
    let item, entries = [], history = [], pending = [];
    if (kind === 'student') { item = d.students.find(s => s.id === key); entries = d.ledger.filter(l => l.studentId === key); history = d.records.filter(l => l.studentId === key); pending = d.lessons.filter(l => l.studentId === key && l.status === 'scheduled').map(l => ({ ...l, canWrite: Date.parse(l.start) <= Date.now() })); }
    if (kind === 'lesson') item = d.lessons.find(l => l.id === key);
    if (kind === 'group') { item = d.groups.find(g => g.id === key); entries = d.bookings.filter(b => b.groupId === key); }
    this.setData({ modal: item ? { kind, item, entries, history, pending } : null });
  },
  reopenDetail() { if (this.data.modal) this.detail(this.data.modal.kind, this.data.modal.item.id); },
  input(e) { this.setData({ [`form.draft.${e.currentTarget.dataset.key}`]: e.detail.value }); },
  select(e) {
    const f = this.data.form.fields.find(f => f.key === e.currentTarget.dataset.key);
    this.setData({ [`form.draft.${f.key}`]: f.options[Number(e.detail.value)].value, [`form.chosen.${f.key}`]: f.options[Number(e.detail.value)].label });
  },
  makeForm(action, title, fields, initial = {}, extra = {}) {
    const draft = {}, chosen = {};
    fields.forEach(f => {
      draft[f.key] = initial[f.key] ?? (f.type === 'select' ? f.options[0]?.value || '' : '');
      if (f.type === 'select') chosen[f.key] = f.options.find(o => o.value === draft[f.key])?.label || '请选择';
    });
    this.setData({ form: { action, title, fields, draft, chosen, extra: { opId: opId(), ...extra } } });
  },
  launch(e) {
    const action = e.currentTarget.dataset.action, item = e.currentTarget.dataset.lessonId ? this.data.lessons.find(l => l.id === e.currentTarget.dataset.lessonId) : this.data.modal?.item || {};
    const field = (key, label, type = 'text', options) => ({ key, label, type, options: options || [] });
    const studentField = field('studentId', '选择学生', 'select', this.data.students.map(s => ({ value: s.id, label: s.name })));
    const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    if (action === 'student' || action === 'editStudent') return this.makeForm('student', action === 'student' ? '新建学生档案' : '修改学生档案', [field('name', '姓名'), field('phone', '联系方式'), field('level', '网球水平'), field('goal', '训练目标', 'textarea')], action === 'editStudent' ? item : {}, action === 'editStudent' ? { id: item.id } : {});
    if (action === 'credit') return this.makeForm('credit', '增加或调整课时', [field('amount', '变动课时（增加填正数，退回或纠正可填负数）'), field('reason', '变动原因', 'textarea')], {}, { studentId: item.id });
    if (['lesson', 'personal', 'editLesson'].includes(action)) {
      const edit = action === 'editLesson', kind = edit ? item.kind : action === 'personal' ? 'personal' : 'private';
      if (kind === 'private' && !studentField.options.length) return wx.showToast({ title: '请先建立学生档案', icon: 'none' });
      return this.makeForm('lesson', edit ? '修改时间安排' : kind === 'personal' ? '添加个人安排' : '安排私教课程',
        [field('title', '安排名称'), ...(kind === 'private' ? [studentField] : []), field('date', '日期', 'date'), field('time', '时间', 'time'), field('location', '地点'), field('note', '备注', 'textarea')],
        edit ? { ...item, date: item.start.slice(0, 10), time: item.start.slice(11, 16) } : { date: today, time: '18:00' }, { kind, ...(edit ? { id: item.id } : {}) });
    }
    if (action === 'complete' || action === 'absent') return this.makeForm('complete', action === 'absent' ? '记录缺席 · 不扣课' : '完成私教课程',
      action === 'absent' ? [field('feedback', '备注', 'textarea')] : [field('content', '本节课训练内容', 'textarea'), field('feedback', '个人反馈与建议', 'textarea'), field('amount', '本次扣除课时', 'digit')], { amount: '1' }, { id: item.id, absent: action === 'absent' });
    if (action === 'group') return this.makeForm('group', '发布团课', [field('title', '团课名称'), field('date', '日期', 'date'), field('time', '时间', 'time'), field('location', '上课地点'), field('content', '训练内容与说明', 'textarea'), field('capacity', '人数上限', 'number'), field('price', '单次价格（元，线下收款）', 'digit')], { date: today, time: '19:00', capacity: '4' });
    if (action === 'finishGroup') return this.makeForm('groupStatus', '完成团课', [field('content', '实际训练内容', 'textarea')], item, { id: item.id, status: 'completed' });
    if (action === 'feedback') {
      const b = this.data.bookings.find(b => b.id === e.currentTarget.dataset.id);
      return this.makeForm('groupFeedback', `${b.name} · 个人反馈`, [field('studentId', '关联学员档案', 'select', [{ value: 'unlinked', label: '暂不关联' }, ...this.data.students.map(s => ({ value: s.id, label: `${s.name} · ${s.phone || '未留联系方式'}` }))]), field('attendance', '出勤情况', 'select', [{ value: 'attended', label: '已出勤' }, { value: 'absent', label: '缺席' }]), field('feedback', '评价与练习建议', 'textarea')], { ...b, studentId: b.studentId || 'unlinked', attendance: b.attendance === 'absent' ? 'absent' : 'attended' }, { id: b.id });
    }
    if (action === 'book') return this.makeForm('book', '填写报名信息', [field('name', '姓名'), field('phone', '手机号', 'number')], {}, { groupId: this.groupId });
  },
  async submit() {
    if (this.data.busy) return;
    const f = this.data.form, p = { ...f.extra, ...f.draft };
    if (f.fields.some(x => x.type === 'select' && !p[x.key])) return wx.showToast({ title: '请选择完整信息', icon: 'none' });
    ['amount', 'capacity', 'price'].forEach(k => { if (k in p) p[k] = p[k] === '' ? NaN : Number(p[k]); });
    if (p.date) { p.start = `${p.date}T${p.time}:00+08:00`; delete p.date; delete p.time; }
    this.setData({ busy: true });
    try { await api.call(f.action, p, this.data.publicView); this.setData({ form: null }); await this.refresh(); wx.showToast({ title: f.action === 'book' ? '报名成功' : '已保存', icon: 'success' }); }
    catch (e) { wx.showModal({ title: '暂未保存', content: e.message, showCancel: false }); }
    finally { this.setData({ busy: false }); }
  },
  async command(e) {
    const action = e.currentTarget.dataset.action, item = this.data.modal?.item;
    const id = e.currentTarget.dataset.id || item?.id;
    const confirmation = await wx.showModal({ title: '确认取消？', content: action === 'cancelLesson' ? '取消后保留记录，不扣课时。' : '取消后保留记录。报名名额将释放；线下收款请自行处理。', confirmText: '确认取消', confirmColor: '#a3422c' });
    if (!confirmation.confirm || this.data.busy) return;
    this.setData({ busy: true });
    try { await api.call(action, { id, ...(action === 'groupStatus' ? { status: 'cancelled' } : {}) }); await this.refresh(); }
    catch (e) { wx.showModal({ title: '操作失败', content: e.message, showCancel: false }); }
    finally { this.setData({ busy: false }); }
  },
  previewGroup() { wx.navigateTo({ url: `/pages/home/index?groupId=${this.data.modal.item.id}` }); },
  onShareAppMessage() {
    const g = this.data.modal?.kind === 'group' ? this.data.modal.item : this.data.publicGroup;
    return { title: g ? `${g.title}｜限${g.capacity}人` : '场上 · 网球教学', path: g ? `/pages/home/index?groupId=${g.id}` : '/pages/home/index' };
  }
});
