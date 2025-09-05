const express = require('express');
const cors = require('cors');
const multer = require('multer');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());
app.use('/uploads', express.static('uploads'));

// Ensure uploads directory exists
if (!fs.existsSync('uploads')) {
  fs.mkdirSync('uploads');
}

// Database setup
const db = new sqlite3.Database(process.env.NODE_ENV === 'production' ? ':memory:' : 'database.db');

// Create recordings table if it doesn't exist
db.run(`
  CREATE TABLE IF NOT EXISTS recordings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    filename TEXT NOT NULL,
    filepath TEXT NOT NULL,
    filesize INTEGER NOT NULL,
    createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, 'uploads/');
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
  res.json({ status: 'OK', message: 'Server is running' });
});

// Upload recording
app.post('/api/recordings', upload.single('video'), (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const { filename, path: filepath, size } = req.file;
    
    db.run(
      'INSERT INTO recordings (filename, filepath, filesize) VALUES (?, ?, ?)',
      [filename, filepath, size],
      function(err) {
        if (err) {
          // Delete the uploaded file if DB operation fails
          if (fs.existsSync(filepath)) {
            fs.unlinkSync(filepath);
          }
          return res.status(500).json({ error: 'Failed to save recording metadata' });
        }
        
        res.status(201).json({
          message: 'Recording uploaded successfully',
          recording: {
            id: this.lastID,
            filename,
            filepath,
            filesize: size,
            createdAt: new Date().toISOString()
          }
        });
      }
    );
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
  db.all('SELECT * FROM recordings ORDER BY createdAt DESC', (err, rows) => {
    if (err) {
      console.error('Database error:', err);
      return res.status(500).json({ error: 'Failed to fetch recordings' });
    }
    
    res.json(rows);
  });
});

// Get specific recording
app.get('/api/recordings/:id', (req, res) => {
  const { id } = req.params;
  
  db.get('SELECT * FROM recordings WHERE id = ?', [id], (err, row) => {
    if (err) {
      console.error('Database error:', err);
      return res.status(500).json({ error: 'Failed to fetch recording' });
    }
    
    if (!row) {
      return res.status(404).json({ error: 'Recording not found' });
    }
    
    const filePath = path.join(__dirname, row.filepath);
    
    // Check if file exists
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'File not found on server' });
    }
    
    try {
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
});

// Download specific recording
app.get('/api/recordings/:id/download', (req, res) => {
  const { id } = req.params;
  
  db.get('SELECT * FROM recordings WHERE id = ?', [id], (err, row) => {
    if (err) {
      console.error('Database error:', err);
      return res.status(500).json({ error: 'Failed to fetch recording' });
    }
    
    if (!row) {
      return res.status(404).json({ error: 'Recording not found' });
    }
    
    const filePath = path.join(__dirname, row.filepath);
    
    // Check if file exists
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'File not found on server' });
    }
    
    try {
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
});

// Delete a recording
app.delete('/api/recordings/:id', (req, res) => {
  const { id } = req.params;
  
  db.get('SELECT * FROM recordings WHERE id = ?', [id], (err, row) => {
    if (err) {
      console.error('Database error:', err);
      return res.status(500).json({ error: 'Failed to find recording' });
    }
    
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
    db.run('DELETE FROM recordings WHERE id = ?', [id], function(err) {
      if (err) {
        console.error('Database error:', err);
        return res.status(500).json({ error: 'Failed to delete recording' });
      }
      
      res.json({ message: 'Recording deleted successfully' });
    });
  });
});

// Start server
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
});

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('Shutting down gracefully');
  db.close((err) => {
    if (err) {
      console.error(err.message);
    }
    console.log('Database connection closed.');
    process.exit(0);
  });
});