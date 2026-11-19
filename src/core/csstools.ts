import postcss from 'postcss';
import { calculate, compare } from 'specificity';
import less from 'less';
import { sanitizeHTMLToDom } from 'obsidian';

type Specificity = ReturnType<typeof calculate>;
interface Winner { important: boolean; inline: boolean; specificity: Specificity; order: number; }

/** Inline matching author rules without modifying the live preview. */
export function applyCSS(html: string, css: string, doc: Document = document): string {
  const holder = doc.createElement('div');
  holder.append(sanitizeHTMLToDom(html));
  const elements = Array.from(holder.querySelectorAll<HTMLElement>('*'));
  const winners = new WeakMap<HTMLElement, Map<string, Winner>>();
  const zero = { A: 0, B: 0, C: 0 };
  for (const element of elements) {
    const properties = new Map<string, Winner>();
    for (const name of Array.from(element.style || [])) {
      properties.set(name, { important: element.style.getPropertyPriority(name) === 'important', inline: true, specificity: zero, order: -1 });
    }
    winners.set(element, properties);
  }
  let order = 0;
  postcss.parse(css).walkRules(rule => {
    // A standalone export has no viewport or interactive state. Do not apply
    // conditional rules as if they were unconditional author rules.
    if (rule.parent?.type !== 'root') return;
    for (const selector of rule.selectors) {
      const pseudo = /::(before|after)\s*$/.exec(selector);
      const matchSelector = pseudo ? selector.slice(0, pseudo.index) : selector;
      let specificity: Specificity;
      let matching: HTMLElement[];
      try {
        specificity = calculate(selector);
        matching = elements.filter(element => element.matches(matchSelector));
      } catch { continue; } // e.g. host-only selectors unsupported by the export DOM.
      for (const element of matching) {
        let target = element;
        if (pseudo) {
          const declaration = rule.nodes.find(node => node.type === 'decl' && node.prop === 'content');
          if (!declaration || declaration.type !== 'decl' || /^(none|normal)$/.test(declaration.value)) continue;
          const quoted = /^(['"])([\s\S]*)\1$/.exec(declaration.value);
          if (!quoted) continue;
          const key = `data-obridge-${pseudo[1]}`;
          target = Array.from(element.children).find(child => child.hasAttribute(key)) as HTMLElement;
          if (!target) {
            target = doc.createElement('span');
            target.setAttribute(key, '');
            if (pseudo[1] === 'before') element.prepend(target); else element.append(target);
            winners.set(target, new Map());
          }
          target.textContent = quoted[2];
        }
        const properties = winners.get(target)!;
        rule.walkDecls(declaration => {
          if (declaration.prop === 'content') return;
          const candidate = { important: !!declaration.important, inline: false, specificity, order: ++order };
          const previous = properties.get(declaration.prop);
          const wins = !previous || (candidate.important !== previous.important
            ? candidate.important
            : !previous.inline && (compare(candidate.specificity, previous.specificity) > 0
              || (compare(candidate.specificity, previous.specificity) === 0 && candidate.order >= previous.order)));
          if (wins) {
            target.style.setProperty(declaration.prop, declaration.value, declaration.important ? 'important' : '');
            properties.set(declaration.prop, candidate);
          }
        });
      }
    }
  });
  return holder.innerHTML;
}

/** Compile a note in isolation: no JavaScript, plugins, disk imports or HTTP imports. */
export async function compileCSS(source: string): Promise<string> {
  if (/@(?:import|plugin)\b/i.test(source.replace(/\/\*[\s\S]*?\*\//g, ''))) {
    throw new Error('本地样式笔记暂不支持 @import 或 @plugin，请将所需样式放在同一笔记中。');
  }
  const result = await less.render(source, {
    javascriptEnabled: false,
    plugins: [{ install(compiler: any, manager: any) {
      manager.addFileManager(new class extends compiler.FileManager {
        supports() { return true; }
        supportsSync() { return true; }
        loadFile() { return Promise.reject(new Error('样式编译不允许读取外部文件。')); }
        loadFileSync() { throw new Error('样式编译不允许读取外部文件。'); }
      }());
    } }],
  });
  return result.css;
}
