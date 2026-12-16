import {EditorState,StateEffect,StateField} from '@codemirror/state'
import {EditorView,lineNumbers,keymap,drawSelection,highlightActiveLine,highlightActiveLineGutter,Decoration} from '@codemirror/view'
import {history,defaultKeymap,historyKeymap,undo,redo,undoDepth,redoDepth} from '@codemirror/commands'
import {searchKeymap,openSearchPanel} from '@codemirror/search'
import {autocompletion,completionKeymap} from '@codemirror/autocomplete'
import {syntaxHighlighting,HighlightStyle,bracketMatching} from '@codemirror/language'
import {tags as t} from '@lezer/highlight'
import {latex,latexLanguage} from 'codemirror-lang-latex'

const colors=HighlightStyle.define([
  {tag:[t.keyword,t.controlKeyword,t.name,t.macroName,t.definitionKeyword],color:'var(--code)'},
  {tag:[t.atom,t.number,t.bool,t.string,t.special(t.string),t.attributeName,t.labelName],color:'var(--literal)'},
  {tag:[t.bracket,t.punctuation,t.meta,t.operator],color:'var(--punctuation)'},
  {tag:t.comment,color:'var(--comment)',fontStyle:'italic'},
  {tag:[t.heading,t.strong],color:'var(--heading)',fontWeight:'600'}
])
const markLine=StateEffect.define()
const error=StateField.define({
  create(){return Decoration.none},
  update(before,tr){
    for(const e of tr.effects)if(e.is(markLine))return e.value?Decoration.set([Decoration.line({class:'cm-errorline'}).range(tr.state.doc.line(e.value).from)]):Decoration.none
    return tr.docChanged?Decoration.none:before
  },
  provide:f=>EditorView.decorations.from(f)
})
export function sourceView(source,mode,change,action){
  const el=id=>document.getElementById(id)
  const editing=mode==='edit'
  function updateDepth(state){
    el('undo').disabled=!undoDepth(state)
    el('redo').disabled=!redoDepth(state)
  }
  const ext=[
    lineNumbers(), EditorView.lineWrapping,syntaxHighlighting(colors),error,
    EditorView.contentAttributes.of({'aria-label':editing?'LaTeX source':'Read-only source preview',spellcheck:'false',autocapitalize:'off',autocorrect:'off'}),
    EditorState.tabSize.of(2)
  ]
  if(editing)ext.push(
    latex({enableLinting:false,enableTooltips:false,enableAutocomplete:true}),
    history(),drawSelection(),bracketMatching(),highlightActiveLine(),highlightActiveLineGutter(),
    autocompletion({activateOnTypingDelay:230,maxRenderedOptions:8,defaultKeymap:false}),
    keymap.of([{key:'Mod-Enter',run:()=>{action('build');return true}},
      {key:'Mod-s',run:()=>{action('save');return true}},...completionKeymap,...defaultKeymap,...historyKeymap,...searchKeymap]),
    EditorView.updateListener.of(update=>{
      if(update.docChanged){updateDepth(update.state);change(update.state.doc.toString())}
    })
  )
  else ext.push(latexLanguage,EditorState.readOnly.of(true),EditorView.editable.of(false),
    EditorView.contentAttributes.of({tabindex:'0','aria-readonly':'true'}))
  const view=new EditorView({parent:el('code'),doc:source,extensions:ext})
  if(editing) {
    updateDepth(view.state)
    el('undo').onclick=()=>{undo(view);view.focus()}
    el('redo').onclick=()=>{redo(view);view.focus()}
    el('find').onclick=()=>openSearchPanel(view)
  }
  function bounded(line){return line>0&&line<=view.state.doc.lines?line:0}
  return {
    destroy:()=>view.destroy(),
    mark:line=>view.dispatch({effects:markLine.of(bounded(line))}),
    jump(line){
      const selected=bounded(line)
      if(selected){
        const anchor=view.state.doc.line(selected).from
        view.dispatch({selection:{anchor},effects:EditorView.scrollIntoView(anchor,{y:'center'})})
        view.focus()
      }
    },
    focusTitle(){
      if(matchMedia('(max-width:766px)').matches)return
      const title=/\\title\{([^{}\n]+)\}/.exec(view.state.doc.toString())
      if(title) view.dispatch({selection:{anchor:title.index+7,head:title.index+7+title[1].length}})
      view.focus()
    },
  }
}
