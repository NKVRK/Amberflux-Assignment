const express = require('express');
const cors = require('cors');
const multer = require('multer');
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());

// Ensure uploads directory exists in the correct location
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

app.use('/uploads', express.static(uploadsDir));

// Database setup - use in-memory database for production
let db;
if (process.env.NODE_ENV === 'production') {
  db = new Database(':memory:');
  console.log('Using in-memory database for production');
} else {
  db = new Database(path.join(__dirname, 'database.db'));
  console.log('Using file-based database for development');
}

// Create recordings table if it doesn't exist
db.exec(`
  CREATE TABLE IF NOT EXISTS recordings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    filename TEXT NOT NULL,
    filepath TEXT NOT NULL,
    filesize INTEGER NOT NULL,
    createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

// Prepare SQL statements
const insertRecording = db.prepare('INSERT INTO recordings (filename, filepath, filesize) VALUES (?, ?, ?)');
const getAllRecordings = db.prepare('SELECT * FROM recordings ORDER BY createdAt DESC');
const getRecordingById = db.prepare('SELECT * FROM recordings WHERE id = ?');
const deleteRecordingById = db.prepare('DELETE FROM recordings WHERE id = ?');

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadsDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, 'recording-' + uniqueSuffix + '.webm');
  }
});

const upload = multer({ 
  storage: storage,
  limits: {
    fileSize: 50 * 1024 * 1024 // 50MB limit
  },
  fileFilter: (req, file, cb) => {
    // Check if the file is a video
    if (file.mimetype.startsWith('video/')) {
      cb(null, true);
    } else {
      cb(new Error('Only video files are allowed!'), false);
    }
  }
});

// Error handling middleware for multer
app.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'File too large. Maximum size is 50MB.' });
    }
  }
  res.status(400).json({ error: error.message });
});

// API Routes

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({ 
    status: 'OK', 
    message: 'Server is running',
    environment: process.env.NODE_ENV || 'development'
  });
});

// Upload recording
app.post('/api/recordings', upload.single('video'), (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const { filename, path: filepath, size } = req.file;
    
    // Store relative path in database
    const relativePath = path.relative(__dirname, filepath);
    
    // Use transaction for atomic operation
    const result = db.transaction(() => {
      const info = insertRecording.run(filename, relativePath, size);
      return {
        id: info.lastInsertRowid,
        filename,
        filepath: relativePath,
        filesize: size,
        createdAt: new Date().toISOString()
      };
    })();
    
    res.status(201).json({
      message: 'Recording uploaded successfully',
      recording: result
    });
    
  } catch (error) {
    // Delete the uploaded file if any error occurs
    if (req.file && req.file.path && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    console.error('Upload error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get all recordings
app.get('/api/recordings', (req, res) => {
  try {
    const recordings = getAllRecordings.all();
    res.json(recordings);
  } catch (error) {
    console.error('Database error:', error);
    res.status(500).json({ error: 'Failed to fetch recordings' });
  }
});

// Get specific recording
app.get('/api/recordings/:id', (req, res) => {
  const { id } = req.params;
  
  try {
    const row = getRecordingById.get(id);
    
    if (!row) {
      return res.status(404).json({ error: 'Recording not found' });
    }
    
    const filePath = path.join(__dirname, row.filepath);
    
    // Check if file exists
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'File not found on server' });
    }
    
    // Set headers for video playback
    res.setHeader('Content-Type', 'video/webm');
    res.setHeader('Content-Disposition', `inline; filename="${row.filename}"`);
    
    // Create read stream and handle errors
    const readStream = fs.createReadStream(filePath);
    
    readStream.on('error', (error) => {
      console.error('File stream error:', error);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Error streaming file' });
      }
    });
    
    readStream.pipe(res);
    
  } catch (error) {
    console.error('File handling error:', error);
    res.status(500).json({ error: 'Error processing file' });
  }
});

// Download specific recording
app.get('/api/recordings/:id/download', (req, res) => {
  const { id } = req.params;
  
  try {
    const row = getRecordingById.get(id);
    
    if (!row) {
      return res.status(404).json({ error: 'Recording not found' });
    }
    
    const filePath = path.join(__dirname, row.filepath);
    
    // Check if file exists
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'File not found on server' });
    }
    
    // Set headers to force download
    res.setHeader('Content-Type', 'video/webm');
    res.setHeader('Content-Disposition', `attachment; filename="${row.filename}"`);
    
    // Create read stream and pipe to response
    const readStream = fs.createReadStream(filePath);
    
    readStream.on('error', (error) => {
      console.error('File stream error:', error);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Error downloading file' });
      }
    });
    
    readStream.pipe(res);
    
  } catch (error) {
    console.error('File handling error:', error);
    res.status(500).json({ error: 'Error processing file download' });
  }
});

// Delete a recording
app.delete('/api/recordings/:id', (req, res) => {
  const { id } = req.params;
  
  try {
    const row = getRecordingById.get(id);
    
    if (!row) {
      return res.status(404).json({ error: 'Recording not found' });
    }
    
    // Delete the file from filesystem
    const filePath = path.join(__dirname, row.filepath);
    if (fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
      } catch (error) {
        console.error('File deletion error:', error);
        // Continue with database deletion even if file deletion fails
      }
    }
    
    // Delete the record from database
    deleteRecordingById.run(id);
    
    res.json({ message: 'Recording deleted successfully' });
    
  } catch (error) {
    console.error('Database error:', error);
    res.status(500).json({ error: 'Failed to delete recording' });
  }
});

// Start server
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
});

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('Shutting down gracefully');
  if (db) {
    db.close();
    console.log('Database connection closed.');
  }
  process.exit(0);
});