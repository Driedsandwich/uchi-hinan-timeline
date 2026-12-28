import {createRoot} from 'react-dom/client';
import App from './App';
import './styles.css';

const root=createRoot(document.getElementById('root')!);
let navigation=0;
function renderApp(){
 root.render(<App key={navigation}/>);
}

window.addEventListener('hashchange',({oldURL,newURL})=>{
 if([oldURL,newURL].some(url=>new URL(url).hash.startsWith('#plan='))){
  navigation++;
  renderApp();
 }
});
renderApp();
