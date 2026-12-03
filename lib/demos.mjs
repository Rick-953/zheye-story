import { makeStory } from './story.mjs'

const stories = [
  {
    id: 'demo-coast', title: '潮汐来信', genre: '悬疑', description: '在末班电车抵达前，一封迟到了十年的信被吹回站台。',
    premise: '第一人称。沿海小镇的车站即将关闭。旧日的信件会在涨潮时现身，旅客可以改变自己与一段往事的关系。',
    preference: '缓慢揭开谜底，给重逢保留余韵。', style: '沿海小镇，褪色蓝绿，胶片色调，夏末日光',
    characters: [{ name: '许遥', info: '老车站的代理站长，读过那封信的初稿', personality: '有耐心，遇到自己的事会转移话题', look: '短黑发，深红色外套，手腕缠着一根褪色的蓝绳' }],
    location: '海岸线·旧车站', opening: '末班车之前',
    panels: [['', '海风从铁轨上吹过来，带着海盐和一点金属气味。站台的挂钟停在六点十七分。你收回旅行包时，发现长凳上多了一封信。'],
      ['许遥', '“等一下。你脚边那封……能让我看看日期吗？”'],
      ['', '邮戳是十年前的今天。信封背面有你自己的名字，却不是你的笔迹。远处，电车的灯在第一道弯亮了起来。'],
      ['许遥', '“列车进站以后，潮水就上来了。我在这儿待了这么多年，只见过一次这样的信。”']],
    routes: [
      ['当场拆开信封', '我坐过这一班', [['', '信纸上只有一行字：请坐靠窗的位置，那儿有我没来得及看的海。落款是许遥。你抬头，她已经记不得自己是什么时候写下的。'], ['许遥', '“我后来一直没坐上那班车。”她把钥匙放上长凳，“今天能一起吗？”']]],
      ['请许遥讲十年前的事', '潮声之下', [['许遥', '“那天我本来想道别。车到站了，我又把信从邮筒里摸了出来。”'], ['', '你们调快了挂钟，第一次听见它走。下一秒，你想起自己曾在这里等过一个人，而且那天从来没有下雨。']]],
      ['带着信踏上末班车', '下一站是夏天', [['', '车厢里没有乘客。海从窗外一寸寸退去，露出你小时候埋在滩涂里的玻璃瓶。车停在一座早已拆掉的站台。'], ['许遥', '年轻许多的许遥在门外举起一支笔。“我可以借你的名字写封信吗？”你给她让出了靠窗的位置。']]],
    ],
  },
  {
    id: 'demo-glass', title: '玻璃温室', genre: '奇幻', description: '一座只在雨夜开门的温室，收藏着无人记得的名字。',
    premise: '温室会根据放在窗边的物品长出一段回忆。临时看守必须在天亮前归还其中一个名字。',
    preference: '安静的奇幻氛围，以具体物件表现记忆。', style: '墨绿植物，旧玻璃，温润散射光',
    characters: [{ name: '林葵', info: '最后一位温室看守', personality: '温和，做决定很快', look: '齐肩卷发，墨绿色工作围裙' }],
    location: '植物园·掌温室', opening: '雨停之前',
    panels: [['', '雨水顺着玻璃拱顶流下来。每过一盏灯，苗床上就响起一个陌生名字。第三盏灯边，唯一漆黑的花盆里放着你的旧房钥匙。'], ['林葵', '“温室今晚搬家。你可以带走一个名字，剩下的会跟着雨水走。”'], ['', '花盆边缘有两块可插拔的小木牌。你认得其中一个字迹，像小时候厨房冰箱上总也贴不齐的字条。']],
    routes: [
      ['翻开有熟悉字迹的木牌', '厨房的灯', [['', '背面写的是你母亲的小名。你已经很多年没听人这么叫她。叶片上浮出一小扇亮着的窗，窗边放着切了半个的梨。'], ['林葵', '“带回家吧。你想起来的时候，雨就会停一会儿。”']]],
      ['种下那枚旧钥匙', '三号苗床', [['', '你把钥匙埋进最干的一格。泥土中传来门锁打开的响声。林葵蹲下来，把一块空木牌交给你。'], ['林葵', '“今年留个位置。这里还会长出你没见过的东西。”']]],
      ['陪林葵等到雨停', '地上的水汽', [['', '天蒙蒙亮时，林葵唱了半支童谣。名字从玻璃上滑下来，一笔一划失去形状。'], ['', '你最后还是记下了她的名字。走出门时，她从衣兜摸出一小袋种子，替你把袋口扎紧。']]],
    ],
  },
  {
    id: 'demo-orbit', title: '轨道以外', genre: '科幻', description: '地球背面的最后一次通话，有人把信号留给了你。',
    premise: '近地轨道退役空间站。通信即将中断，玩家收听一段跨过十七个轨道周期的延时讯息。',
    preference: '技术描写简明，情绪克制，给选择留下取舍。', style: '深黑宇宙，城市灯带，薄青色大气边缘',
    characters: [{ name: '苏岑', info: '地面站夜班工程师', personality: '习惯用精确数字掩盖紧张', look: '棕短发，深灰色耳机，淡蓝衬衣' }],
    location: '近地轨道·望舷', opening: '余下六十秒',
    panels: [['', '地球背面没有边界，只有一团团灯火。电台整晚静得像空杯子，直到第十七圈，耳机里传来两下敲击。'], ['苏岑', '“频道还有六十秒。按下回复键以后，这条消息可能要飞十七圈才能到我这里。”'], ['', '录音灯的红色映在舷窗上。清理计时器旁边，躺着一支你一直没扔掉的铅笔。']],
    routes: [
      ['录下你看到的地球', '远处的灯', [['', '你报给她听：海岸是亮的，北边偶尔有一点绿。下面有一条路，比舷窗里的城市更亮。'], ['', '十七圈以后，苏岑关掉值班桌的日光灯。她侧过头，听见你描述她窗外的街。']]],
      ['请她替你保留一段录音', '播放键', [['苏岑', '“收到，会用你的名字存一份。”'], ['', '你深吸一口气，念出登上来以前没能说完的话。广播结束了，你最后听到的是对方拉近椅子的声音。']]],
      ['让频道留在打开的位置', '十七圈之后', [['', '没有人继续说话。你把手搭在窗边，看一块暗蓝慢慢变成白昼。'], ['苏岑', '很久以后，耳机的电流里传来一句“我在”。它可能是过去，也可能此刻。你应了一声。']]],
    ],
  },
]

const arrivals = {
  'demo-coast': { title: '寄往昨天的站台', look: '蓬松的靛色短发，白色罩衫，深蓝上衣与斜挎包', meter: '潮位',
    lines: [['许遥', '你迟到了。', '微笑'], ['我', '我看了一眼空空的站台。「可末班车还没来。」', '困惑'],
      ['许遥', '我说的不是电车。是你约我见面的日期。', '平静'], ['老站长', '小遥，潮要涨了。把长椅上那封信交给他吧。', '平静']] },
  'demo-glass': { title: '玻璃上的敲门声', look: '深紫色长辫，象牙白外套，颈间挂一把铜钥匙', meter: '记忆',
    lines: [['林葵', '轻一点。你每敲一下玻璃，就有一朵花忘记自己的名字。', '微笑'], ['我', '我松开抬到一半的手。可刚刚那三声，明明是从里面传出来的。', '惊讶'],
      ['林葵', '嗯。是你种的那一盆，它听得出你的脚步声。', '平静']] },
  'demo-orbit': { title: '第十七圈', look: '黑色短发，灰黑色飞行服，浅蓝臂章', meter: '信号',
    lines: [['苏岑', '地面呼叫。你还留着我那支铅笔吗？', '微笑'], ['我', '我握住舷窗边的铅笔。空间站退役十分钟前，第一个问题居然是这个。', '惊讶'],
      ['苏岑', '那就好。等会儿如果听不见我了，有三个数字要你写下来。', '平静']] },
}

export function upgradeDemo(story) {
  const demoId = story.demo === true ? story.id : story.demo
  const intro = arrivals[demoId]
  if (!intro || story.nodes.arrival || story.root !== 'opening') return false
  const opening = story.nodes.opening
  const otherName = stories.find(item => item.id === demoId).characters[0].name
  if (!story.characters.some(person => person.side === 'player')) {
    const player = story.characters.find(person => person.name === '我')
    if (player) player.side = 'player'
    else story.characters.unshift({ name: '我', side: 'player', look: intro.look, personality: '', info: '玩家扮演的主角' })
  }
  story.characters.forEach(person => { person.side ??= 'other' })
  if (demoId === 'demo-coast' && !story.characters.some(person => person.name === '老站长')) story.characters.push({ name: '老站长', side: 'other', look: '银发，深蓝制服与制帽', personality: '寡言', info: '十年前在此值班的站长' })
  const playerName = story.characters.find(person => person.side === 'player').name
  const cast = (speaker, expression) => [playerName, otherName, ...(speaker === '老站长' ? [speaker] : [])].map(name => ({ name, expression: name === speaker ? expression : '平静' }))
  story.stats ??= []
  if (!story.stats.length) story.stats.push({ name: intro.meter, value: 2, max: 5 })
  for (const node of Object.values(story.nodes)) {
    node.panels.forEach((panel, index) => {
      panel.cast ??= cast(panel.speaker, index % 2 ? '微笑' : '惊讶')
      panel.stats ??= { [intro.meter]: node.ending ? 5 : 3 }
    })
  }
  story.nodes.arrival = { id: 'arrival', title: intro.title, parent: '', via: '', next: opening.id, scene: opening.scene,
    panels: intro.lines.map(([speaker, text, expression]) => ({ speaker, text, cast: cast(speaker, expression), stats: { [intro.meter]: 2 } })),
    memory: `${intro.title}。${intro.lines[0][1]}`, ending: false, choices: [], drafts: {}, activeDraft: '', position: 0, visitedAt: null }
  opening.parent = 'arrival'
  story.root = 'arrival'
  if (!story.playedAt && story.current === opening.id && !opening.position) story.current = 'arrival'
  return true
}

export function demos() {
  return stories.map(({ id, location, opening, panels, routes, ...details }, index) => {
    const story = { ...makeStory({ ...details, system: '' }), id, demo: true, root: 'opening', current: 'opening' }
    story.createdAt = new Date(Date.now() - index * 1000).toISOString()
    story.updatedAt = story.createdAt
    const scene = { key: id, prompt: location }
    const section = (sectionId, title, script, parent, via) => ({ id: sectionId, title, parent, via,
      panels: script.map(([speaker, text]) => ({ speaker, text })), memory: `${opening}。${title}。`, scene,
      ending: Boolean(parent), choices: [], drafts: {}, activeDraft: '', position: 0, visitedAt: null })
    const root = section('opening', opening, panels, '', '')
    root.choices = routes.map(([choice]) => choice)
    root.activeDraft = 'demo'
    root.drafts.demo = { note: '', ids: [] }
    story.nodes.opening = root
    for (const [routeIndex, [choice, title, script]] of routes.entries()) {
      const sectionId = `route-${routeIndex}`
      story.nodes[sectionId] = section(sectionId, title, script, root.id, choice)
      root.drafts.demo.ids.push(sectionId)
    }
    upgradeDemo(story)
    return story
  })
}
