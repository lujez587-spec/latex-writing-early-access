// Every public analytics dimension is a finite category, never free text.
export const channels = new Set(['direct','google','bing','search','reddit','github','producthunt',
  'hackernews','x','linkedin','youtube','wechat','zhihu','xiaohongshu','bilibili','directory','email',
  'chatgpt','ai','community','friend','other'])
export const validCampaign = v => typeof v === 'string' && /^(?:launch|beta|guide|template|camp(?:0[1-9]|[1-9][0-9]))?$/.test(v)
export const plans = new Set(['self-hosted','hosted-free','solo','team','private'])
export const heardFrom = new Set(['','search','ai','github','reddit','social','community','directory','friend','other'])
export const offers = {solo:'solo-usd-7-v1', team:'team-usd-12-per-seat-v1'}
export const uuid = v => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v)
