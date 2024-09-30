const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');

const app = express();
const server = http.createServer(app);

// Use cors middleware to allow requests from different origins
app.use(cors({
  origin: 'http://192.168.1.119:3000', // Allow the react frontend to connect (change depending on local ipv4 address)
  methods: ['GET', 'POST'],
  credentials: true
}));

const io = new Server(server, {
  cors: {
    origin: 'http://192.168.1.119:3000', // Allow your frontend origin (change depending on local ipv4 address)
    methods: ['GET', 'POST']
  }
});

io.on('connection', (socket) => {
  console.log('User connected:', socket.id);

  // Listen for editor content changes from any user
  socket.on('editorContent', (content) => {
    // Broadcast the content to all other connected clients
    socket.broadcast.emit('editorContent', content);
  });

  socket.on('disconnect', () => {
    console.log('User disconnected:', socket.id);
  });
});

server.listen(4000, () => {
  console.log('WebSocket server is running on port 4000');
});