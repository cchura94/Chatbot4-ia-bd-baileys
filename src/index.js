const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, delay } = require("baileys");
const QRCode = require("qrcode");
const axios = require("axios");
require('dotenv').config()

const PDFDocument = require('pdfkit');
const fs = require('fs');


let productos = [];
const userContext = {};

async function connectToWhatsApp(){
    const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys');

    const sock = makeWASocket({
        auth: state
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update

        if(connection === 'close') {
            const shouldReconnect = lastDisconnect.error?.output?.statusCode !== DisconnectReason.loggedOut
            console.log('connection closed due to ', lastDisconnect.error, ', reconectando ', shouldReconnect)
            // reconnect if not logged out
            if(shouldReconnect) {
                connectToWhatsApp()
            }
        } else if(connection === 'open') {
            console.log('Conexion Abierta')
        }

        if(qr){
            console.log(await QRCode.toString(qr, {type: 'terminal', small: true}));
        }
    });

    sock.ev.on("messages.upsert", async (event) => {
        for (const m of event.messages) {
            // console.log(JSON.stringify(m, undefined, 2))
            console.log(JSON.stringify(userContext, undefined, 2));
            const id = m.key.remoteJid;
            
            if(event.type != 'notify' || m.key.fromMe || id.includes('@g.us') || id.includes('@broadcast')){
                return true;
            }

            generarCatalogo();
        
            const nombre = m.pushName;
            const mensaje = m.message?.conversation || m.message?.extendedTextMessage?.text;

            if(!userContext[id]){
                userContext[id] = {lista_mensajes:[], nombre: nombre};
            }

            await delay(100);
            await sock.sendPresenceUpdate('composing', id);
            await delay(800);

            const respuestaIA = await conectarConOpenAI(mensaje, id);
            const intencion = await conectarConOpenAIDeterminarIntencion(mensaje);

            if(intencion == "catalogo"){
                await sock.sendMessage(id, {text: "Lenviamos nuestro catalogo con los productos disponibles"});
                await sock.sendMessage(id, {document: {url: "./catalogo.pdf"}, fileName: 'catalogo de productos'})
                await sock.sendMessage(id, {text: respuestaIA});
            }else{
                await sock.sendMessage(id, {text: respuestaIA});
            }
            // console.log(respuestaIA);
        }
    })
}

connectToWhatsApp();

async function conectarConOpenAI(pregunta, id){

    if(userContext[id]?.lista_mensajes.length == 0){
        userContext[id].lista_mensajes = [
            { role: "system", content: "Actúa como parte del equipo de ventas de nuestra empresa (tienda de electronica) responde en no más de 30 palabras y en caso de las imagenes enviar en texto plano. (solo debes responder a consultas sobre nuestros productos): "+JSON.stringify(productos) },
        ]
    }

    userContext[id]?.lista_mensajes.push({ role: "user", content: pregunta })
    const mensajes = userContext[id]?.lista_mensajes;

    const { data } = await axios.post("https://api.openai.com/v1/chat/completions", {
        "model": "gpt-4.1",
        "messages": mensajes
    },{
        headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer "+process.env.TOKEN_OPENAI
        }
    });

    userContext[id].lista_mensajes.push(data.choices[0].message);

    return data.choices[0].message.content;
}



async function conectarConOpenAIDeterminarIntencion(pregunta){

    const { data } = await axios.post("https://api.openai.com/v1/chat/completions", {
        "model": "gpt-4.1",
        "messages": [
            { role: "system", content: "Identifica la intención del mensaje del cliente solo 2 intenciones ['catalogo', 'información'] solo en el caso si consulta por muchos productos puedes identificar la intención catalogo. como resultado retorna solo la inteción en una sola palabra." },
            { role: "user", content: pregunta }
        ]
    },{
        headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer "+process.env.TOKEN_OPENAI
        }
    });
    
    return data.choices[0].message.content;
}

/*
async function conectarConOpenAI(pregunta){

    const { data } = await axios.post("https://api.openai.com/v1/chat/completions", {
        "model": "gpt-4.1",
        "messages": [
            { role: "system", content: "Actúa como parte del equipo de ventas de nuestra empresa electronica (ofrecemos teclado, monitores y demás) responde en no más de 30 palabras. (solo debes responder a consultas sobre nuestros productos)" },
            { role: "user", content: pregunta }
        ]
    },{
        headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer "+process.env.TOKEN_OPENAI
        }
    });
    
    return data.choices[0].message.content;
}
*/

async function generarCatalogo(){
    
const {data} = await axios.get("https://fakestoreapi.com/products");
productos = data;

// Crear el documento PDF
const doc = new PDFDocument({ margin: 30, size: 'A4' });
const writeStream = fs.createWriteStream('catalogo.pdf');
doc.pipe(writeStream);

// Estilos
doc.fontSize(20).text('Listado de Productos', { align: 'center' });
doc.moveDown(1);

const startY = doc.y;
let y = startY;
const lineHeight = 100;
const pageHeight = doc.page.height - doc.page.margins.bottom;

// Encabezados
doc.fontSize(10).text('ID', 30, y);
doc.text('Título', 60, y);
doc.text('Precio', 250, y);
doc.text('Categoría', 310, y);
doc.text('Rating', 420, y);
y += 20;

// Contenido
productos.forEach((p, index) => {
  if (y + lineHeight > pageHeight) {
    doc.addPage();
    y = doc.y;
  }

  doc.fontSize(10).text(p.id.toString(), 30, y);
  doc.text(p.title.substring(0, 40), 60, y);
  doc.text(`$${p.price}`, 250, y);
  doc.text(p.category, 310, y);
  doc.text(`${p.rating.rate} (${p.rating.count})`, 420, y);

  y += 20;



  doc.fillColor('black');
  y += 30;
});

doc.end();

writeStream.on('finish', () => {
  console.log('PDF generado: catalogo.pdf');
});

} 
