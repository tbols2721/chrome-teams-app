import assert from 'node:assert/strict';

// The installed page is bundled HTML, not a network fetch or a user-data view.
export async function checkChangelog(context, extensionId, popupPage, optionsPage, ledger) {
  const base=`chrome-extension://${extensionId}/`;
  const popup=await context.newPage();
  const observed=[];
  // Capture before navigation, including the new tab's first resource.
  const observe=request=>{
    if(!/^https?:/.test(request.url()))return;
    try{if(request.frame().url().startsWith(base))observed.push(request.url());}catch{/* non-page worker traffic is outside this static page assertion */}
  };
  context.on('request',observe);
  let history;
  try {
    await context.setOffline(true);
    await popup.goto(base+popupPage);
    const open=popup.getByRole('link',{name:"What's new",exact:true});
    await open.waitFor();await open.focus();
    [history]=await Promise.all([context.waitForEvent('page'),open.press('Enter')]);
    await history.getByRole('heading',{name:"What's new",exact:true}).waitFor();
    assert.match(history.url(),/^chrome-extension:\/\//);
    const sections=history.locator('section[data-version]');
    assert.equal(await sections.count(),ledger.releases.length);
    for(let i=0;i<ledger.releases.length;i++){
      const row=ledger.releases[i],section=sections.nth(i);
      assert.equal(await section.getAttribute('data-version'),row.version);
      assert.equal(await section.getByRole('heading',{level:2}).textContent(), row.version+(i===0?' · Installed':''));
      assert.equal(await section.locator('time').textContent(),row.date);
      assert.deepEqual(await section.locator('li').allTextContents(),row.changes.map(c=>`${c.kind}: ${c.text}`));
    }
    assert.equal(await history.locator('script,img,iframe,object,embed').count(),0);
    assert.deepEqual(await history.locator('[href]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('href'))),['../ui.css','../changelog.css','../options/index.html']);
    await history.setViewportSize({width:320,height:640});
    await history.evaluate(()=>document.documentElement.style.fontSize='200%');
    assert.ok(await history.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'history overflows narrow large text');
    const link=history.getByRole('link',{name:'Open Options',exact:true});
    const bounds=await link.boundingBox();assert.ok(bounds.width>=48&&bounds.height>=48);
    await link.click();
    await history.getByRole('heading',{name:'Recap Export options'}).waitFor();
    assert.equal(history.url(),base+optionsPage);
    await history.getByRole('link',{name:"What's new",exact:true}).click();
    await history.getByRole('heading',{name:"What's new",exact:true}).waitFor();
    await history.reload();await history.getByRole('heading',{name:"What's new",exact:true}).waitFor();
    assert.deepEqual(observed,[],'history or explicit local entry requested an external resource');
  } finally {
    context.off('request',observe);
    await context.setOffline(false);
    await history?.close();await popup.close();
  }
  console.log('Offline installed changelog: popup keyboard entry, exact notes, Options return, 320px/200% text and reload passed');
}
