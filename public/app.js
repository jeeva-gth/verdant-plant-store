"use strict";
const $ = id => document.getElementById(id);
const money = n => "₹" + n.toLocaleString("en-IN");
function element(tag, text, cls) {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    if (cls) el.className = cls;
    return el;
}
function button(text, label, action) {
    const el = element("button", text);
    el.setAttribute("aria-label", label);
    el.onclick = action;
    return el;
}

// Each blade starts at its stem. Mirror the two halves around the midrib.
const shapes = [
    "M0 0 C-48 -74 -130 -32 -109 58 Q-98 67 -34 52 Q-110 80 -105 90 L-97 119 Q-84 125 -24 91 Q-94 143 -86 148 L-69 177 Q-54 170 -23 139 L-60 191 Q-41 221 0 257Z",
    "M0 0 Q-49 100 0 320Z",
    "M0 0 C-61 -79 -155 33 0 206Z",
    "M0 0 C-118 -12 -45 87 -74 133 Q-118 240 0 251Z",
    "M0 0 Q-103 80 0 251Z",
    "M0 0 Q-24 30 0 99Z"
];
const greens = ["#103e31","#216344","#498247","#84a94d","#174c39"];
let bladeId = 0;
function blade(x,y,r,s,k,c) {
    const clip = "blade-" + ++bladeId;
    const veins = Array.from({length:10}, (_,i) =>
        `<path d="M0 ${i*23+4} q-37 26 -98 28" fill="none" stroke="#faffac" opacity=".26"/>`).join("");
    const halves = [1,-1].map((a,i)=>`<g transform="scale(${a} 1)">
        <path fill="${greens[(c+i)%5]}" d="${shapes[k]}"/>
        <g clip-path="url(#${clip})">${veins}</g>
        ${k===0 ? '<ellipse cx="-24" cy="33" rx="6" ry="13" fill="#082f27" transform="rotate(32 -24 33)"/>' : ""}
    </g>`).join("");
    return `<g transform="translate(${x} ${y}) rotate(${r}) scale(${s})">
        <defs><clipPath id="${clip}"><path d="${shapes[k]}"/></clipPath></defs>${halves}
        <path d="M-2 0 L0 ${[254,315,202,246,248,98][k]} L2 0" fill="#d6e787" opacity=".75"/></g>`;
}
function artwork(k) {
    const wrap = element("div", undefined, "art");
    let drawing = "";
    if (k < 0) {
        drawing = [[55,32,-38,1.35,2],[380,90,63,1.44,0],[600,6,14,1.5,2],
            [310,265,142,1.32,1],[55,410,184,1.24,3],[500,370,197,1.5,0],
            [220,555,198,1.48,2],[585,538,107,1.52,1],[12,477,239,1.3,0]]
            .map(([x,y,r,s,c])=>blade(x,y,r,s,k===-1?0:2,c)).join("");
    } else {
        const count = k===1 ? 11 : 7;
        for(let i=0;i<count;i++) {
            const t = (i/(count-1)-.5)*2;
            const x = 300+t*135, y = 95+Math.abs(t)*136+(i%2)*36;
            const stem = `<path d="M300 408 Q${x} 242 ${x} ${y}" fill="none" stroke="#406637" stroke-width="6"/>`;
            const c = (i*3)%4;
            if(k===1) drawing+=blade(300+t*52,405,180+t*26,1.08-(i%3)*.14,k,c);
            else if(k===5) {
                drawing+=stem;
                for(let j=0;j<10;j++) for(const side of [-1,1])
                    drawing+=blade(x+(300-x)*j*j/120,y+j*24,180+side*62,.36+j*.05,k,c);
            } else {
                drawing+=stem+blade(x,y,-t*51,.76+(i%2)*.16,k,c);
                if(k===2) drawing+=blade(x+t*64,y+132,-t*20,.58,k,c);
            }
        }
        if(k===4) drawing+=blade(296,285,198,.74,4,2).replaceAll("#498247","#fffcee").replaceAll("#84a94d","#dedfba");
        drawing+='<ellipse cx="300" cy="512" rx="144" ry="14" fill="#203929" opacity=".14"/><path fill="#c97048" d="M188 365H412L383 505Q300 527 217 505Z"/><path fill="#a94c32" d="M350 365H412L383 505L326 514Z"/><rect x="180" y="354" width="240" height="39" rx="8" fill="#e49063"/>';
    }
    wrap.innerHTML=`<svg aria-hidden="true" viewBox="0 0 600 550" preserveAspectRatio="xMidYMid slice">${drawing}</svg>`;
    return wrap;
}
$("canopy").append(artwork(-1));
$("garden").append(artwork(-2));

const cart = $("cart"), bag = new Map(), filters = document.querySelectorAll(".filter");
let category = "", request, pending = false;
const max = p => Math.min(20,p.stock);
function card(p) {
    const article = element("article");
    const art = artwork((p.id-1)%6);
    art.append(element("span",p.category));
    const add = button(p.stock ? "+" : "Sold out","Add "+p.name+" to bag",()=>{
        const quantity = bag.get(p.id)?.quantity || 0;
        bag.set(p.id,{...p,quantity:Math.min(quantity+1,max(p))});
        openBag();
    });
    add.disabled = !p.stock || pending;
    if (!p.stock) add.removeAttribute("aria-label");
    article.append(art,add,element("h3",p.name),element("p",p.note),element("strong",money(p.price)));
    return article;
}
async function catalog() {
    request?.abort();
    const controller = request = new AbortController();
    filters.forEach(f=>f.setAttribute("aria-pressed", f.dataset.category===category));
    $("catalog-status").replaceChildren();
    $("result-count").textContent="Finding your plants…";
    try {
        const params = new URLSearchParams({q:$("search").value.trim(),category});
        const response = await fetch("/api/products?"+params,{signal:controller.signal});
        if (!response.ok) throw Error();
        const {items,total} = await response.json();
        if(controller.signal.aborted) return;
        $("products").replaceChildren(...items.map(card));
        $("result-count").textContent=total+" plant"+(total===1?"":"s");
        if(!total) $("catalog-status").append("No matches. ",button("Clear filters","Clear filters",()=>{
            category="";
            $("search").value="";
            $("search").focus();
            catalog();
        }));
    } catch {
        if(controller.signal.aborted) return;
        $("products").replaceChildren();
        $("result-count").textContent="Couldn’t load plants.";
        $("catalog-status").append(button("Try again","Retry catalog",catalog));
    }
}
filters.forEach(f=>f.onclick=()=>{category=f.dataset.category; catalog();});
$("search").oninput=catalog;

function renderBag(message="") {
    let count=0,total=0;
    const rows=$("cart-items");
    rows.replaceChildren();
    for(const p of bag.values()) {
        count+=p.quantity;
        total+=p.quantity*p.price;
        const row=element("article");
        const controls=element("div",undefined,"quantity");
        const change = n=>{
            p.quantity+=n;
            if(!p.quantity) bag.delete(p.id);
            renderBag(p.quantity ? p.name+", quantity "+p.quantity : p.name+" removed");
            const group=$("row-"+p.id);
            const target=group?.querySelector(n>0?".plus":".minus");
            (target && !target.disabled ? target : group?.querySelector("button:enabled") || $("close-cart")).focus();
        };
        const minus=button("−","Decrease "+p.name,()=>change(-1));
        const plus=button("+","Increase "+p.name,()=>change(1));
        minus.className="minus";
        plus.className="plus";
        plus.disabled=p.quantity>=max(p);
        minus.disabled=p.quantity<=1;
        controls.id="row-"+p.id;
        controls.append(minus,element("span",p.quantity),plus,button("Remove","Remove "+p.name,()=>change(-p.quantity)));
        row.append(element("strong",p.name),element("span",money(p.price*p.quantity)), controls);
        if(plus.disabled) row.append(element("small","Limit reached"));
        rows.append(row);
    }
    if(!count) rows.append(element("p","Your bag is empty."));
    rows.querySelectorAll("button").forEach(b=>b.disabled ||= pending);
    $("cart-count").textContent=count;
    $("drawer-count").textContent="("+count+")";
    $("subtotal").textContent=money(total);
    $("checkout").disabled=pending || !count;
    $("cart-status").textContent=message;
}
function openBag() {
    cart.showModal();
    $("close-cart").focus();
    if(!pending) renderBag();
}
$("open-cart").onclick=openBag;
$("close-cart").onclick=()=>cart.close();
$("checkout").onclick=async ()=>{
    if(pending || !bag.size) return;
    pending=true;
    $("close-cart").focus();
    renderBag("Placing demo order…");
    document.querySelectorAll("#products button").forEach(b=>b.disabled=true);
    let message;
    try {
        const items=Array.from(bag.values(),({id,quantity})=>({id,quantity}));
        const response=await fetch("/api/demo-orders",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({items})});
        const data=await response.json();
        if(response.ok) {
            bag.clear();
            message="Demo order #"+data.id+" recorded for "+money(data.total)+". No payment or delivery.";
        } else message=data.error+" Adjust your bag and try again.";
    } catch {
        message="Couldn’t confirm the demo order. Check your connection before retrying.";
    } finally {
        pending=false;
        renderBag(message);
        if(!cart.open) cart.showModal();
        catalog();
    }
};
catalog();
