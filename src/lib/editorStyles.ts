import { StyleModule } from 'style-mod';

/**
 * CodeMirror adds the styles it needs through style-mod, which puts them in a `<style>` element when the editor sits
 * in the page itself. The console's Content Security Policy allows only its own style sheets (`style-src 'self'`), so
 * the browser refuses that element and the editor would lose styles it needs to work, such as where its caret and
 * lines go. A constructed style sheet adopted by the document isn't markup the policy governs, so the rules go there
 * instead. Modules keep the order style-mod gives them, so later ones still win.
 */
const sheet = new CSSStyleSheet();
const mounted: StyleModule[] = [];

StyleModule.mount = (root, modules) => {
  const list = Array.isArray(modules) ? modules : [modules];
  let next = 0;
  for (const module of list) {
    let index = mounted.indexOf(module);
    if (index > -1 && index < next) {
      mounted.splice(index, 1);
      next -= 1;
      index = -1;
    }
    if (index === -1) mounted.splice(next++, 0, module);
    else next = index + 1;
  }
  sheet.replaceSync(mounted.map((module) => module.getRules()).join('\n'));
  const target = root as DocumentOrShadowRoot;
  if (!target.adoptedStyleSheets.includes(sheet)) target.adoptedStyleSheets = [sheet, ...target.adoptedStyleSheets];
};
