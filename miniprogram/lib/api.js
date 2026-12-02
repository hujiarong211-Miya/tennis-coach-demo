const config = require('../config');
async function call(action, payload = {}, publicView = false) {
  if (config.demo) return require('./demo').call(action, payload, publicView);
  if (!config.envId) throw new Error('请先配置云开发环境');
  const { result } = await wx.cloud.callFunction({ name: 'api', data: { action, payload } });
  if (!result?.ok) throw new Error(result?.error || '连接失败，请重试');
  return result.data;
}
module.exports = { call };
