import {icon} from './icons.js';
import {language,seconds,clock,controls,holdRates} from './library.js';
import {codecName,channels} from './stats.js';
import {style,profiles,preferredSub,forgetSub} from './captions.js';
const el=(tag,cls='',text='')=>{
    const n=document.createElement(tag);n.className=cls;n.textContent=text;return n;
};
const glyph=i=>{const n=el('span');n.innerHTML=icon(i);return n;};
const divider=()=>el('hr');
const sp=rate=>String(rate)+'×';
function row(text,onClick,options={}){
    const {detail,on,number,suffix,graphic}=options;
    const b=el('button',on?'chosen':'');
    if(graphic)b.append(glyph(graphic));
    if(number!=null){
        const tag=el('span','num',String(number));
        if(on)tag.replaceChildren(glyph('bars'));
        b.append(tag);
    }
    const body=el('span','text');
    body.append(el('span','',text));
    if(detail)body.append(el('small','',detail));
    b.append(body);
    if(on && number==null)b.append(glyph('check'));
    if(suffix)b.append(el('span','suffix',suffix));
    b.onclick=onClick;
    return b;
}
function kv(label,value) {
    const n=el('div','kv');n.append(el('span','',label),el('span','',value));return n;
}
function step(label,display,change) {
    const d=el('div','stepper'), v=el('b','',display());
    d.append(el('span','',label));
    for(const dir of [-1,1]){
        const btn=el('button');
        btn.setAttribute('aria-label',(dir<0?'减少':'增加')+label);
        btn.append(glyph(dir<0?'minus':'plus'));
        btn.onclick=()=>{change(dir);v.textContent=display();};
        d.append(btn);if(dir<0)d.append(v);
    }
    return d;
}
function toggle(label,pref,key,changed) {
    const btn=row(label,()=>{
        pref[key]=!pref[key];
        btn.setAttribute('aria-checked',String(!!pref[key]));
        changed(pref[key]);
    });
    btn.setAttribute('role','switch');btn.setAttribute('aria-checked',String(!!pref[key]));
    btn.append(el('span','switch'));
    return btn;
}
function resettable(input,value,formatted){
    input.dataset.default=String(value);
    input.title='双击恢复 '+formatted;
}
function presets(label,options,format,select){
    const group=el('div','step-options');
    group.setAttribute('role','group');group.setAttribute('aria-label',label);
    for(const n of options){
        const b=el('button','',format(n));
        b.value=String(n);
        b.onclick=()=>select(n);
        group.append(b);
    }
    return {group,paint:n=>{
        for(const b of group.children)b.setAttribute('aria-pressed',String(Number(b.value)===n));
    }};
}
function playbackControls(p,holder){
    for(const [key,{name,min,max,factor,initial}] of Object.entries(controls)){
        const scaling=key==='ui';
        const line=el('div','tone-line playback-tune');
        const slider=el('input','tone-slider'),title=el('label','',name);
        slider.type='range';slider.id='tune-'+key;slider.min=min;slider.max=max;slider.step=1;
        title.htmlFor=slider.id;
        slider.setAttribute('aria-label',name);
        resettable(slider,initial,initial+(scaling?'%':' 秒'));
        const value=el('b','tune-value'),field=scaling?null:el('input','step-value');
        const quick=scaling?null:presets(name+'秒数',[5,10,15,30,60],n=>n+' 秒',n=>{
            field.value=String(n);apply(n);
        });
        const paint=n=>{
            slider.value=String(n);
            slider.style.setProperty('--pct',100*(n-min)/(max-min)+'%');
            slider.setAttribute('aria-valuetext',n+(scaling?'%':' 秒'));
            if(scaling)value.textContent=n+'%';
            quick?.paint(n);
        };
        const apply=n=>{
            paint(n);
            if(p.prefs[key]===n/factor)return;
            p.prefs[key]=n/factor;p.applyControls();p.history.save();
        };
        if(scaling){
            // A moving slider track makes dragging towards the minimum jumpy.
            // Scale the player live and let the menu follow on release.
            let origin,releaseTimer;
            slider.onpointerdown=e=>{
                origin=e.clientX;clearTimeout(releaseTimer);
                if(p.releaseScale)return;
                const panel=p.id('panel'),css=getComputedStyle(panel);
                const box={fontSize:css.fontSize,right:css.right,bottom:css.bottom,maxHeight:css.maxHeight};
                Object.assign(panel.style,box);
                p.releaseScale=()=>{
                    clearTimeout(releaseTimer);
                    for(const key of Object.keys(box))panel.style[key]='';
                    p.releaseScale=null;
                };
            };
            slider.onpointerup=e=>{
                // Keep the target under the pointer for a second click.
                if(Math.abs(e.clientX-origin)>3)p.releaseScale?.();
                else releaseTimer=setTimeout(()=>p.releaseScale?.(),420);
            };
            slider.onpointercancel=slider.onblur=()=>p.releaseScale?.();
        }else{
            field.type='number';field.inputMode='numeric';field.min=min;field.max=max;field.step=1;
            field.setAttribute('aria-label',name+'秒数');
            field.title=min+'～'+max+' 秒';
            field.value=String(p.prefs[key]);
            field.onfocus=()=>field.select();
            field.oninput=()=>{
                const n=field.valueAsNumber;
                if(Number.isInteger(n)&&n>=min&&n<=max)apply(n);
            };
            field.onblur=()=>{
                const n=field.valueAsNumber;
                if(Number.isFinite(n))apply(Math.min(max,Math.max(min,Math.round(n))));
                field.value=String(p.prefs[key]);
            };
            value.append(field,el('span','','秒'));
        }
        slider.oninput=()=>{
            apply(slider.valueAsNumber);
            if(field)field.value=slider.value;
        };
        paint(Math.round(p.prefs[key]*factor));
        line.append(title,slider,value);
        if(quick)line.append(quick.group);
        holder.append(line);
    }
    const boost=el('div','boost-options');
    const rates=presets('长按倍速',holdRates,sp,n=>{
        if(p.prefs.holdRate===n)return;
        p.prefs.holdRate=n;rates.paint(n);p.applyControls();p.history.save();
    });
    rates.paint(p.prefs.holdRate);
    boost.append(el('span','','长按倍速'),rates.group);
    boost.title='长按键盘 → 或鼠标右键，松开恢复原速';
    holder.append(boost);
}
function pictureControls(p,holder){
    const view=p.picture,pref=p.prefs.pq;
    if(view.nativeOnly){
        holder.append(el('p','explain','当前使用 Chrome 原生 HDR。参考还原需要 HTTPS 和可用的 WebGPU，内网 HTTP 页面不提供这项调整。'),
            row('返回播放设置',()=>p.menu('settings'),{graphic:'exit'}));
        return;
    }
    const control=row('参考还原',()=>view.toggle(),{suffix:'H'});
    control.setAttribute('role','switch');control.setAttribute('aria-checked',String(view.enabled));
    control.append(el('span','switch'));
    holder.append(control);
    if(view.error)holder.append(el('p','explain','当前环境未通过 HDR 渲染检查，已恢复 Chrome 原生播放。'));
    const select=el('div','tone-target');
    for(const [value,name] of [['auto','自动'],['hdr','HDR 屏'],['sdr','SDR 屏']]){
        const option=el('button','',name);
        option.setAttribute('aria-pressed',String(pref.output===value));
        option.onclick=()=>view.output(value);
        select.append(option);
    }
    holder.append(select);
    const info=(pref.output==='auto'?'浏览器报告':'指定输出')+(view.hdr?' HDR 屏':' SDR 屏');
    holder.append(el('p','explain',info+'  ·  '+view.label));
    const positive=v=>(v>0?'+':'')+(v/10).toFixed(1);
    const slider=(key,title,min,max,step,format,parent=holder)=>{
        const line=el('label','tone-line'),display=el('b','',format(view.tuning[key]));
        const input=el('input','tone-slider');
        input.type='range';input.setAttribute('aria-label',title);
        Object.assign(input,{min,max,step,value:view.tuning[key],disabled:!view.enabled});
        const initial=view.defaults[key];
        resettable(input,initial,format(initial));
        const paint=()=>input.style.setProperty('--pct',100*(+input.value-min)/(max-min)+'%');
        paint();
        input.oninput=()=>{
            const v=+input.value;
            display.textContent=format(v);paint();
            view.tune(key,v);
        };
        input.onchange=()=>p.main.focus({preventScroll:true});
        line.append(el('span','',title),input,display);parent.append(line);
    };
    holder.append(divider());
    slider('ev','亮度',-15,15,1,v=>positive(v)+' EV');
    slider('shadows','暗部',-10,10,1,positive);
    slider('sat','饱和度',60,140,2,v=>v+'%');
    if(view.hdr){
        const box=el('details','tone-limits');
        box.append(el('summary','','屏幕亮度参数'));
        slider('white','参考白',80,480,10,v=>v+' nit',box);
        slider('peak','峰值',400,4000,50,v=>v+' nit',box);
        holder.append(box);
    }
    holder.append(divider(),row('恢复参考值',()=>view.tune('reset'),{graphic:'replay'}),row('返回播放设置',()=>p.menu('settings'),{graphic:'exit'}));
}
function captionSettings(p,holder){
    const cfg=style(p.prefs),sub=p.subIndex===-2?p.local:p.entry.subs[p.subIndex];
    const pgs=sub?.Codec==='PGS',rich=!!(sub?.header||sub?.document);
    const apply=()=>p.applyPrefs();
    const refresh=()=>{apply();p.ass.choose();p.menu('captionStyle');};
    function range(key,name,min,max,unit='%',step=5){
        const row=el('label','tone-line'),input=el('input','tone-slider'),val=el('b');
        input.type='range';input.min=min;input.max=max;input.step=step;input.value=cfg[key];
        const initial=style({})[key];
        resettable(input,initial,initial+unit);
        input.setAttribute('aria-label',name);
        const paint=()=>{
            val.textContent=input.value+unit;
            input.style.setProperty('--pct',100*(+input.value-min)/(max-min)+'%');
        };
        input.oninput=()=>{cfg[key]=+input.value;paint();apply();};
        paint();row.append(el('span','',name),input,val);holder.append(row);
    }
    holder.append(row('字幕与音轨',()=>p.menu('tracks'),{graphic:'exit'}),
        row('自动选择',()=>p.menu('subPriority'),{suffix:profiles[cfg.priority]+'  ›'}),
        toggle('按剧集记住选择',cfg,'remember',apply),divider());
    if(rich)holder.append(toggle('保留 ASS 原版样式',cfg,'original',refresh));
    if(pgs||rich&&cfg.original){
        holder.append(el('p','explain',pgs?'图片字幕保留原始字形和颜色。':'沿用字幕组的排版和字体。关闭后可以自定义文字样式。'));
    }else{
        const strip=el('div','tone-target');
        for(const [key,label] of Object.entries({white:'白色',warm:'暖白',yellow:'黄色',aqua:'浅蓝'})){
            const b=el('button','',label);
            b.setAttribute('aria-pressed',String(cfg.color===key));
            b.onclick=()=>{cfg.color=key;apply();for(const item of strip.children)item.setAttribute('aria-pressed',String(item===b));};
            strip.append(b);
        }
        holder.append(strip);
        range('outline','描边',0,4,' px',.5);
        range('bg','背景',0,95);
        range('bottom','距底部',0,45,'%',1);
        holder.append(toggle('文字阴影',cfg,'shadow',apply));
    }
    if(p.picture.available)range('light','HDR 字幕亮度',30,100);
    range('opacity','不透明度',15,100);
    holder.append(divider(),row('恢复默认样式',()=>{
        const {priority,remember}=cfg;
        delete p.prefs.subtitleStyle;
        Object.assign(style(p.prefs),{priority,remember});p.prefs.size=1;refresh();
    },{graphic:'replay'}));
}
export function renderMenu(p,kind) {
    const {info,item,entry,prefs,engine,history}=p;
    const holder=p.id('options');
    const title=p.q('.heading h2');
    holder.replaceChildren();
    const setTitle=name=>title.textContent=name;
    const soundText=a=>(a.format||codecName(a.kind))+' · '+channels(a.channels)+(a.atmos?' · Atmos 片源':'');
    if(kind==='tracks'){
        setTitle('字幕与音轨');
        const wrap=el('div','split'),sub=el('section'),aud=el('section');
        wrap.append(sub,aud);holder.append(wrap);
        sub.append(el('h3','','字幕'));
        sub.append(row('关闭',()=>p.chooseSub(-1),{on:p.subIndex===-1}));
        for(const [i,s] of entry.subs.entries()) {
            const lang=s.DisplayTitle||s.Title||language(s.Language)||'字幕 '+(i+1);
            const suffix=s.cues?s.Codec:s.IsExternal?'':'内封';
            const detail=s.only?'片段 '+clock(s.only.from)+' – '+clock(s.only.to):s.cues?(s.IsDefault?'内封 · 默认':'内封'):'';
            sub.append(row(lang,()=>p.chooseSub(i),{on:p.subIndex===i,suffix,detail}));
        }
        if(p.local)sub.append(row(p.local.name,()=>p.chooseSub(-2),{on:p.subIndex===-2}));
        sub.append(row('导入本地字幕',()=>p.id('file').click(),{graphic:'up'}));
        aud.append(el('h3','','音轨'));
        info.list.forEach((a,i)=>{
            const same=info.list.filter(b=>b.lang===a.lang && b.format===a.format && b.channels===a.channels);
            const base=language(a.lang)||a.name||'音轨 '+(a.number+1);
            const name=same.length>1?base+' · '+(same.indexOf(a)+1):base;
            aud.append(row(name,()=>p.setAudio(i),{detail:soundText(a),on:info.index===i}));
        });
        aud.append(divider(),toggle('同语言优先 TrueHD',prefs,'preferTrueHd',on=>p.audioPreference('preferTrueHd',on)));
        if(p.ac.destination.maxChannelCount>2)aud.append(toggle('强制立体声',prefs,'stereo',on=>p.audioPreference('stereo',on)));
        holder.append(divider(),row('字幕样式与偏好',()=>p.menu('captionStyle'),{graphic:'captions',suffix:profiles[style(prefs).priority]+'  ›'}),step('字幕大小',()=>Math.round(prefs.size*100)+'%',dir=>{
            prefs.size=Math.max(.6,Math.min(1.8,Math.round((prefs.size+dir*.1)*10)/10));
            p.applyPrefs();
        }),step('字幕延迟',()=> (p.delay>0?'+':'')+p.delay.toFixed(1)+' 秒',dir=>{
            p.delay=Math.min(600,Math.max(-600,Math.round((p.delay+dir*.1)*10)/10));p.draw();
        }));
        if(p.delay)holder.append(row('重置字幕延迟',()=>{p.delay=0;p.draw();p.menu('tracks');}));
    }else if(kind==='captionStyle'){
        setTitle('字幕样式与偏好');
        captionSettings(p,holder);
    }else if(kind==='subPriority'){
        setTitle('自动选择字幕');
        const cfg=style(prefs);
        holder.append(row('返回字幕设置',()=>p.menu('captionStyle'),{graphic:'exit'}));
        for(const [key,name] of Object.entries(profiles))holder.append(row(name,()=>{
            cfg.priority=key;forgetSub(p);prefs.captions='auto';
            p.applyPrefs();p.menu('tracks');
            const i=preferredSub(p,info.defaultSub);
            p.chooseSub(i,false).then(()=>{if(p.kind==='tracks')p.menu('tracks');});
        },{on:cfg.priority===key}));
        holder.append(el('p','explain','手选字幕优先。更改自动选择只会重置当前影片或本剧的手选记录。'));
    }else if(kind==='chapters'){
        setTitle('章节');
        const current=info.chapters.findLastIndex(c=>c.time<=engine.pos+.1);
        info.chapters.forEach((c,i)=>{
            const b=row(c.name,()=>{p.menu(null);p.jump(c.time);},{number:i+1,on:current===i,suffix:clock(c.time)});
            holder.append(b);
            if(i===current)requestAnimationFrame(()=>b.scrollIntoView({block:'nearest'}));
        });
    }else if(kind==='speed'){
        setTitle('播放速度');
        for(const r of [.75,1,1.25,1.5,1.75,2])holder.append(row(r===1?'正常速度':sp(r),()=>p.rate(r),{on:engine.rate===r}));
    }else if(kind==='episodes'){
        const season=item.ParentIndexNumber;
        setTitle(season!=null?'第 '+season+' 季 · 选集':'选集');
        if(!p.episodes.length){
            holder.append(el('p','explain',p.fetching?'正在读取剧集…':'暂时读不到剧集列表。'));
            if(!p.fetching)holder.append(row('重新加载',()=>p.loadList(),{graphic:'replay'}));
        }
        for(const ep of p.episodes){
            const current=ep.Id===item.Id;
            const seen=history.position(ep);
            const len=seconds(ep)||seen.len;
            const pos=current?engine.pos:seen.t;
            const opt=row(ep.Name||'第 '+ep.IndexNumber+' 集',()=>{
                p.menu(null);
                if(!current)p.load(ep.Id);
            },{number:ep.IndexNumber??'·',on:current,suffix:current?'播放中':seen.done?'已看完':len>0?Math.round(len/60)+' 分钟':''});
            if(pos>1 && len>0){
                const progress=el('span','tiny'), mark=el('i');
                mark.style.width=Math.min(100,pos/len*100)+'%';progress.append(mark);opt.querySelector('.text').append(progress);
            }
            holder.append(opt);
            if(current)requestAnimationFrame(()=>opt.scrollIntoView({block:'nearest'}));
        }
    }else if(kind==='picture'){
        setTitle('HDR 画面');
        pictureControls(p,holder);
    }else if(kind==='settings'){
        setTitle('播放设置');
        const apply=()=>p.applyPrefs();
        playbackControls(p,holder);
        holder.append(divider());
        if(p.picture.available)holder.append(row('HDR 画面',()=>p.menu('picture'),{graphic:'screen',suffix:p.picture.label+'  ›'}));
        holder.append(
            toggle('记住本机播放进度',prefs,'remember',apply),
            toggle('自动播放下一集',prefs,'auto',apply),
            toggle('进度条缩略图',prefs,'previews',apply),
            toggle('铺满屏幕',prefs,'fit',apply),
            divider(),
            row('从头播放',()=>{p.menu(null);p.jump(0);engine.setPlay(true);},{graphic:'replay'}),
            row(p.stats.enabled?'关闭播放详情':'播放详情',()=>p.toggleStats(),{graphic:'info',suffix:'I'}),
            row('操作与快捷键',()=>p.menu('keys'),{suffix:'?'}));
        if(window.innerWidth<=540)holder.append(row('播放速度',()=>p.menu('speed'),{suffix:sp(engine.rate)}));
    }else if(kind==='keys'){
        setTitle('操作与快捷键');
        holder.append(kv('临时 '+sp(prefs.holdRate),'长按键盘 → 或鼠标右键'));
        holder.append(kv('精细定位','Shift + 拖动进度条'),kv('恢复默认值','双击设置滑杆'));
        holder.append(kv('播放详情','I'));
        holder.append(kv('章节 / 画中画','J   /   P'));
        if(p.picture.available)holder.append(kv('原生 / 参考还原','H'));
        for(const [key,value] of [['播放或暂停','空格'],['快退 '+prefs.seekBack+' 秒','←'],['快进 '+prefs.seekForward+' 秒','→'],['调整音量','滚轮 · ↑   /   ↓'],['静音','M'],['全屏','双击 · F'],['选集 / 下一集','E   /   N'],['字幕与音轨','S'],['开关字幕','C'],['关闭菜单或返回','Esc']])holder.append(kv(key,value));
    }
}
