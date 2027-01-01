import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPlaceIndex } from '../scripts/catalog.js';

const places = JSON.parse(readFileSync(new URL('../places.json', import.meta.url), 'utf8'));
const index = createPlaceIndex(places);

function checkNames(names) {
  for (const name of names.trim().split(/\s+/)) assert.ok(index.get(name), name);
}

// 独立列举简称，冒号后是不能直接加「省」或「市」的全称。
function checkDivisions(list, suffix, group, count) {
  const divisions = new Set();
  for (const pair of list.trim().split(/\s+/)) {
    const [name, full = name + suffix] = pair.split(':');
    const match = index.get(name);
    assert.ok(match, name);
    assert.equal(index.get(full), match, full);
    divisions.add(match);
  }
  assert.equal(divisions.size, count);
  assert.deepEqual(divisions, new Set(group));
}

test('34 个省级行政区：简称和全称指向同一地点', () => {
  checkDivisions(`
    北京:北京市 天津:天津市 河北 山西 内蒙古:内蒙古自治区 辽宁 吉林 黑龙江 上海:上海市 江苏 浙江 安徽 福建 江西 山东
    河南 湖北 湖南 广东 广西:广西壮族自治区 海南 重庆:重庆市 四川 贵州 云南 西藏:西藏自治区 陕西 甘肃 青海
    宁夏:宁夏回族自治区 新疆:新疆维吾尔自治区 台湾 香港:香港特别行政区 澳门:澳门特别行政区
  `, '省', places.provinces, 34);
});

test('333 个地级行政区：逐省核对地级市、地区、自治州、盟的简称与全称', () => {
  checkDivisions(`
    石家庄 唐山 秦皇岛 邯郸 邢台 保定 张家口 承德 沧州 廊坊 衡水
    太原 大同 阳泉 长治 晋城 朔州 晋中 运城 忻州 临汾 吕梁
    呼和浩特 包头 乌海 赤峰 通辽 鄂尔多斯 呼伦贝尔 巴彦淖尔 乌兰察布 兴安:兴安盟 锡林郭勒:锡林郭勒盟 阿拉善:阿拉善盟
    沈阳 大连 鞍山 抚顺 本溪 丹东 锦州 营口 阜新 辽阳 盘锦 铁岭 朝阳 葫芦岛
    长春 吉林城:吉林市 四平 辽源 通化 白山 松原 白城 延边:延边朝鲜族自治州
    哈尔滨 齐齐哈尔 鸡西 鹤岗 双鸭山 大庆 伊春 佳木斯 七台河 牡丹江 黑河 绥化 大兴安岭:大兴安岭地区
    南京 无锡 徐州 常州 苏州 南通 连云港 淮安 盐城 扬州 镇江 泰州 宿迁
    杭州 宁波 温州 嘉兴 湖州 绍兴 金华 衢州 舟山 台州 丽水
    合肥 芜湖 蚌埠 淮南 马鞍山 淮北 铜陵 安庆 黄山 滁州 阜阳 宿州 六安 亳州 池州 宣城
    福州 厦门 莆田 三明 泉州 漳州 南平 龙岩 宁德
    南昌 景德镇 萍乡 九江 新余 鹰潭 赣州 吉安 宜春 抚州 上饶
    济南 青岛 淄博 枣庄 东营 烟台 潍坊 济宁 泰安 威海 日照 临沂 德州 聊城 滨州 菏泽
    郑州 开封 洛阳 平顶山 安阳 鹤壁 新乡 焦作 濮阳 许昌 漯河 三门峡 南阳 商丘 信阳 周口 驻马店
    武汉 黄石 十堰 宜昌 襄阳 鄂州 荆门 孝感 荆州 黄冈 咸宁 随州 恩施:恩施土家族苗族自治州
    长沙 株洲 湘潭 衡阳 邵阳 岳阳 常德 张家界 益阳 郴州 永州 怀化 娄底 湘西:湘西土家族苗族自治州
    广州 韶关 深圳 珠海 汕头 佛山 江门 湛江 茂名 肇庆 惠州 梅州 汕尾 河源 阳江 清远 东莞 中山 潮州 揭阳 云浮
    南宁 柳州 桂林 梧州 北海 防城港 钦州 贵港 玉林 百色 贺州 河池 来宾 崇左
    海口 三亚 三沙 儋州
    成都 自贡 攀枝花 泸州 德阳 绵阳 广元 遂宁 内江 乐山 南充 眉山 宜宾 广安 达州 雅安 巴中 资阳
    阿坝:阿坝藏族羌族自治州 甘孜:甘孜藏族自治州 凉山:凉山彝族自治州
    贵阳 六盘水 遵义 安顺 毕节 铜仁 黔西南:黔西南布依族苗族自治州 黔东南:黔东南苗族侗族自治州 黔南:黔南布依族苗族自治州
    昆明 曲靖 玉溪 保山 昭通 丽江 普洱 临沧 楚雄:楚雄彝族自治州 红河:红河哈尼族彝族自治州 文山:文山壮族苗族自治州
    西双版纳:西双版纳傣族自治州 大理:大理白族自治州 德宏:德宏傣族景颇族自治州 怒江:怒江傈僳族自治州 迪庆:迪庆藏族自治州
    拉萨 日喀则 昌都 林芝 山南 那曲 阿里:阿里地区
    西安 铜川 宝鸡 咸阳 渭南 延安 汉中 榆林 安康 商洛
    兰州 嘉峪关 金昌 白银 天水 武威 张掖 平凉 酒泉 庆阳 定西 陇南 临夏:临夏回族自治州 甘南:甘南藏族自治州
    西宁 海东 海北:海北藏族自治州 黄南:黄南藏族自治州 海南州:海南藏族自治州 果洛:果洛藏族自治州 玉树:玉树藏族自治州 海西:海西蒙古族藏族自治州
    银川 石嘴山 吴忠 固原 中卫
    乌鲁木齐 克拉玛依 吐鲁番 哈密 昌吉:昌吉回族自治州 博尔塔拉:博尔塔拉蒙古自治州 巴音郭楞:巴音郭楞蒙古自治州
    阿克苏:阿克苏地区 克孜勒苏:克孜勒苏柯尔克孜自治州 喀什:喀什地区 和田:和田地区 伊犁:伊犁哈萨克自治州 塔城:塔城地区 阿勒泰:阿勒泰地区
  `, '市', places.prefectures, 333);
  assert.notEqual(index.get('海南州'), index.get('海南'));
  assert.notEqual(index.get('吉林市'), index.get('吉林'));
});

test('台湾城市、古地名、关口及传教站均有落点，重名地用限定词区分', () => {
  checkNames(`台北 台中 台南 高雄 新竹 花莲 淡水 基隆 嘉义 屏东 彰化 桃园 宜兰 台东 澎湖
    长安 镐京 洛阳 汴京 汴梁 临安 大都 元大都 上都 应天 建康 金陵 天京 北平 盛京 奉天 京师 燕京 幽州 姑苏 广陵 江宁 武林 刺桐
    穗城 羊城 芝罘 登州 胶州 旅顺 威海卫 九龙 新界 府城 喀什噶尔 虎门 十三行 黄埔 沙面 山海关 金田 桂平 定海 舟山 鼓浪屿 马尾
    徐家汇 通州 塘沽 大沽 遵义 延安 瑞金 井冈山 古田 卢沟桥 莫干山 牯岭 庐山 鸡公山 北戴河 肇庆 韶关 韶州 梅州 嘉应 潮州 汕头
    揭阳 江门 台山 佛山 顺德 东莞 惠州 北海 梧州 腾冲 曲阜 泰安 潍县 潍坊 青州 滕县 滕州 邹城 武昌 汉口 汉阳 宜昌 沙市 九江 景德镇
    安庆 芜湖 镇江 扬州 南通 常州 无锡 昆山 嘉兴 湖州 绍兴 余姚 奉化 台州 临海 乐清 瑞安 浦城 建瓯 邵武 漳州 长汀 晋江 安溪 莆田
    宁德 福安 永安 三明 南平 龙岩`);
  assert.deepEqual(index.get('长安').coord, [108.94, 34.26]);
  assert.deepEqual(index.get('大都').coord, [116.41, 39.9]);
  assert.equal(index.get('北宋东京'), index.get('开封'));
  assert.equal(index.get('东京'), index.get('江户'));
  assert.deepEqual(index.get('东京').coord, [139.69, 35.69]);
  assert.notEqual(index.get('广西永安'), index.get('永安'));
});

test('世界各洲的国家有缩放级别，传教城市、港口、旧译和英文名都能定位', () => {
  assert.ok(places.countries.length >= 150);
  assert.ok(places.worldCities.length >= 200);
  for (const country of places.countries) assert.ok(country.zoom, country.name);
  for (const place of [...places.countries, ...places.worldCities]) {
    assert.ok(place.aliases.some(name => /[A-Za-z]/.test(name)), place.name);
  }
  checkNames(`英国 美国 叙利亚 日本 德国 法国 印度 马来西亚 新加坡 澳大利亚 加拿大 韩国 俄罗斯 荷兰 意大利 瑞士 瑞典 挪威 西班牙
    葡萄牙 波兰 伊朗 波斯 土耳其 埃及 南非 巴西 墨西哥 新西兰 以色列 巴勒斯坦 希腊 爱尔兰 丹麦 芬兰 奥地利 比利时 捷克 匈牙利
    泰国 缅甸 越南 菲律宾 印度尼西亚 英格兰 UK USA Syria Japan Germany France India Canada Russia`);
  checkNames(`伦敦 布莱顿 爱丁堡 格拉斯哥 牛津 剑桥 曼彻斯特 利物浦 伯明翰 布里斯托 南安普敦 诺森伯兰 巴塞尔 日内瓦 苏黎世 柏林 汉堡
    慕尼黑 莱比锡 法兰克福 巴门 维滕贝格 巴黎 马赛 里昂 罗马 梵蒂冈 威尼斯 热那亚 佛罗伦萨 米兰 那不勒斯 马德里 里斯本 阿姆斯特丹
    鹿特丹 莱顿 布鲁塞尔 维也纳 布拉格 华沙 斯德哥尔摩 奥斯陆 哥本哈根 赫尔辛基 雅典 君士坦丁堡 伊斯坦布尔 莫斯科 圣彼得堡 基辅
    纽约 波士顿 费城 华盛顿 芝加哥 旧金山 三藩市 洛杉矶 西雅图 亚特兰大 新奥尔良 纽黑文 普林斯顿 多伦多 温哥华 蒙特利尔 渥太华
    墨西哥城 圣保罗 里约热内卢 布宜诺斯艾利斯 利马 哈瓦那 马六甲 槟城 槟榔屿 新加坡 吉隆坡 巴达维亚 雅加达 泗水 曼谷 仰光 马尼拉
    宿务 河内 胡志明市 西贡 金边 万象 加尔各答 孟买 新德里 德里 马德拉斯 金奈 塞兰坡 科伦坡 达卡 卡拉奇 东京 江户 京都 大阪 横滨
    长崎 神户 札幌 福冈 首尔 汉城 釜山 平壤 乌兰巴托 撒马尔罕 布哈拉 阿拉木图 塔什干 大马士革 阿勒颇 安提阿 安条克 耶路撒冷 伯利恒
    拿撒勒 贝鲁特 巴格达 泰西封 德黑兰 伊斯法罕 麦加 利雅得 迪拜 开罗 亚历山大 好望角 开普敦 约翰内斯堡 内罗毕 拉各斯 亚的斯亚贝巴
    悉尼 墨尔本 布里斯班 奥克兰 惠灵顿 London Barmen Serampore Malacca Batavia Calcutta`);
  assert.deepEqual(index.get('London').coord, [-0.13, 51.51]);
  assert.deepEqual(index.get('波斯').coord, index.get('伊朗').coord);
  assert.deepEqual(index.get('巴达维亚').coord, index.get('雅加达').coord);
});
