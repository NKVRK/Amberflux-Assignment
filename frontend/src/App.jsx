import React, { useState, useRef, useEffect } from 'react';
import axios from 'axios';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';

function App() {
  const [recording, setRecording] = useState(false);
  const [recordedChunks, setRecordedChunks] = useState([]);
  const [recordedBlob, setRecordedBlob] = useState(null);
  const [recordedUrl, setRecordedUrl] = useState('');
  const [timer, setTimer] = useState(0);
  const [recordingsList, setRecordingsList] = useState([]);
  const [uploadStatus, setUploadStatus] = useState('');
  const [activeTab, setActiveTab] = useState('record');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  const mediaRecorderRef = useRef(null);
  const timerRef = useRef(null);
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  // Fetch recordings on component mount
  useEffect(() => {
    fetchRecordings();
  }, []);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
        mediaRecorderRef.current.stop();
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(track => track.stop());
      }
      clearInterval(timerRef.current);
    };
  }, []);

  // Update recorded URL when chunks change and upload automatically
  useEffect(() => {
    if (recordedChunks.length > 0 && !recording) {
      const blob = new Blob(recordedChunks, { type: 'video/webm' });
      setRecordedBlob(blob);
      const url = URL.createObjectURL(blob);
      setRecordedUrl(url);
      
      if (videoRef.current) {
        videoRef.current.src = url;
      }
      
      // Automatically upload the recording
      uploadRecording(blob);
    }
  }, [recordedChunks, recording]);

  const fetchRecordings = async () => {
    try {
      setLoading(true);
      const response = await axios.get(`${API_URL}/api/recordings`);
      setRecordingsList(response.data);
    } catch (error) {
      console.error('Error fetching recordings:', error);
      setError('Failed to load recordings. Please try again.');
      setTimeout(() => setError(''), 3000);
    } finally {
      setLoading(false);
    }
  };

  const startRecording = async () => {
    try {
      setError('');
      // Reset previous recording
      setRecordedChunks([]);
      setRecordedBlob(null);
      setRecordedUrl('');
      setTimer(0);
      setUploadStatus('');

      // Check if browser supports recording API
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
        throw new Error('Screen recording is not supported in this browser. Please use Chrome or Edge.');
      }

      // Get display media (screen) and microphone audio
      const displayMedia = await navigator.mediaDevices.getDisplayMedia({
        video: { 
          mediaSource: 'screen',
          cursor: 'always' // Show cursor in recording
        }
      });

      const audioMedia = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          sampleRate: 44100
        }
      });

      // Combine both streams
      const combinedStream = new MediaStream([
        ...displayMedia.getVideoTracks(),
        ...audioMedia.getAudioTracks()
      ]);

      streamRef.current = combinedStream;

      // Create media recorder with proper options
      const options = { 
        mimeType: 'video/webm;codecs=vp9,opus',
        videoBitsPerSecond: 2500000 // 2.5 Mbps
      };
      
      const mediaRecorder = new MediaRecorder(combinedStream, options);
      mediaRecorderRef.current = mediaRecorder;

      // Handle data available event
      mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          setRecordedChunks(prev => [...prev, e.data]);
        }
      };

      // Handle stop event
      mediaRecorder.onstop = () => {
        clearInterval(timerRef.current);
        setRecording(false);
        
        // Stop all tracks
        if (streamRef.current) {
          streamRef.current.getTracks().forEach(track => track.stop());
          streamRef.current = null;
        }
      };

      // Start recording
      mediaRecorder.start(1000); // Collect data every second
      setRecording(true);

      // Start timer
      timerRef.current = setInterval(() => {
        setTimer(prev => {
          if (prev >= 179) { // 3 minutes limit (0-179 = 180 seconds)
            stopRecording();
            return 180;
          }
          return prev + 1;
        });
      }, 1000);

      // Handle if user stops sharing screen
      displayMedia.getVideoTracks()[0].onended = () => {
        stopRecording();
      };

    } catch (error) {
      console.error('Error starting recording:', error);
      setError(error.message || 'Error starting recording. Please make sure you have granted the necessary permissions.');
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
    clearInterval(timerRef.current);
  };

  const downloadRecording = () => {
    if (recordedBlob) {
      const url = URL.createObjectURL(recordedBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `screen-recording-${new Date().toISOString().slice(0, 19)}.webm`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }
  };

  const uploadRecording = async (blob) => {
    if (!blob) return;
    
    try {
      setUploadStatus('uploading');
      
      const formData = new FormData();
      formData.append('video', blob, `recording-${Date.now()}.webm`);
      
      const response = await axios.post(`${API_URL}/api/recordings`, formData, {
        headers: {
          'Content-Type': 'multipart/form-data'
        },
        timeout: 30000 // 30 second timeout
      });
      
      setUploadStatus('success');
      setTimeout(() => setUploadStatus(''), 3000);
      fetchRecordings(); // Refresh the recordings list
      
    } catch (error) {
      console.error('Error uploading recording:', error);
      if (error.code === 'ECONNABORTED') {
        setUploadStatus('timeout');
      } else {
        setUploadStatus('error');
      }
      setTimeout(() => setUploadStatus(''), 5000);
    }
  };

  const handleDownload = async (id, filename) => {
    try {
      // Create a hidden anchor element
      const a = document.createElement('a');
      a.href = `${API_URL}/api/recordings/${id}/download`;
      a.download = filename || `recording-${id}.webm`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (error) {
      console.error('Error downloading recording:', error);
      setError('Failed to download recording. Please try again.');
      setTimeout(() => setError(''), 3000);
    }
  };

  const deleteRecording = async (id) => {
    if (!window.confirm('Are you sure you want to delete this recording? This action cannot be undone.')) {
      return;
    }
    
    try {
      setDeletingId(id);
      await axios.delete(`${API_URL}/api/recordings/${id}`);
      
      // Remove from local state
      setRecordingsList(prev => prev.filter(rec => rec.id !== id));
      
      // Show success message
      setUploadStatus('deleted');
      setTimeout(() => setUploadStatus(''), 3000);
    } catch (error) {
      console.error('Error deleting recording:', error);
      setError('Failed to delete recording. Please try again.');
      setTimeout(() => setError(''), 3000);
    } finally {
      setDeletingId(null);
    }
  };

  const formatTime = (seconds) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const formatFileSize = (bytes) => {
    if (!bytes || bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  const formatDate = (dateString) => {
    const date = new Date(dateString);
    return date.toLocaleDateString() + ' ' + date.toLocaleTimeString();
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50">
      {/* Header */}
      <header className="bg-gradient-to-r from-blue-600 to-indigo-700 text-white shadow-lg">
        <div className="container mx-auto px-4 py-5">
          <div className="flex items-center justify-center">
            <div className="relative">
              <svg className="w-10 h-10 mr-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
              </svg>
            </div>
            <h1 className="text-3xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-blue-200 to-indigo-200">
              ScreenFlow Pro
            </h1>
          </div>
          <p className="text-blue-100 text-center mt-2">Professional Screen & Audio Capture</p>
        </div>
      </header>

      {/* Main Content */}
      <main className="container mx-auto px-4 py-8 max-w-6xl">
        {/* Status Messages */}
        {error && (
          <div className="mb-6 p-4 bg-red-100 border-l-4 border-red-500 text-red-700 rounded-r-md animate-fade-in">
            <div className="flex items-center">
              <svg className="w-5 h-5 mr-2" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z" clipRule="evenodd" />
              </svg>
              {error}
            </div>
          </div>
        )}

        {/* Navigation Tabs */}
        <div className="bg-white rounded-xl shadow-md overflow-hidden mb-8 animate-fade-in-up">
          <div className="flex">
            <button
              className={`flex-1 py-4 font-medium text-center transition-all duration-300 ${activeTab === 'record' ? 'text-blue-600 bg-blue-50 shadow-inner' : 'text-gray-500 hover:text-blue-700 hover:bg-blue-50'}`}
              onClick={() => setActiveTab('record')}
            >
              <div className="flex items-center justify-center">
                <svg className="w-5 h-5 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                </svg>
                Record
              </div>
            </button>
            <button
              className={`flex-1 py-4 font-medium text-center transition-all duration-300 ${activeTab === 'library' ? 'text-blue-600 bg-blue-50 shadow-inner' : 'text-gray-500 hover:text-blue-700 hover:bg-blue-50'}`}
              onClick={() => {
                setActiveTab('library');
                fetchRecordings();
              }}
            >
              <div className="flex items-center justify-center">
                <svg className="w-5 h-5 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
                </svg>
                Library
              </div>
            </button>
          </div>
        </div>

        {activeTab === 'record' ? (
          <div className="bg-white rounded-xl shadow-md p-6 animate-fade-in-up">
            <h2 className="text-2xl font-semibold mb-2 text-gray-800">Record Your Screen</h2>
            <p className="text-gray-600 mb-6">Capture your screen with professional audio commentary</p>
            
            {/* Recording Controls */}
            <div className="flex flex-col items-center justify-center mb-8">
              {!recording ? (
                <button
                  onClick={startRecording}
                  disabled={uploadStatus === 'uploading'}
                  className="bg-gradient-to-r from-blue-500 to-indigo-600 hover:from-blue-600 hover:to-indigo-700 text-white font-bold py-4 px-8 rounded-full flex items-center shadow-lg transition-all duration-300 transform hover:scale-105 disabled:opacity-50 disabled:cursor-not-allowed disabled:transform-none"
                >
                  <svg className="w-6 h-6 mr-2" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM9.555 7.168A1 1 0 008 8v4a1 1 0 001.555.832l3-2a1 1 0 000-1.664l-3-2z" clipRule="evenodd" />
                  </svg>
                  Start Recording
                </button>
              ) : (
                <button
                  onClick={stopRecording}
                  className="bg-gradient-to-r from-red-500 to-red-600 hover:from-red-600 hover:to-red-700 text-white font-bold py-4 px-8 rounded-full flex items-center shadow-lg transition-all duration-300 transform hover:scale-105"
                >
                  <svg className="w-6 h-6 mr-2" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8 7a1 1 0 00-1 1v4a1 1 0 001 1h4a1 1 0 001-1V8a1 1 0 00-1-1H8z" clipRule="evenodd" />
                  </svg>
                  Stop Recording
                </button>
              )}
              
              {recording && (
                <div className="mt-6 bg-red-100 text-red-800 py-3 px-6 rounded-full flex items-center animate-pulse">
                  <div className="w-3 h-3 bg-red-500 rounded-full mr-2 animate-ping"></div>
                  <span className="font-mono font-bold text-lg">{formatTime(timer)}</span>
                  <span className="ml-2">Recording</span>
                  <span className="ml-2 text-xs">(Max: 3:00)</span>
                </div>
              )}
            </div>
            
            {/* Preview Section */}
            {recordedUrl && (
              <div className="mb-6">
                <h3 className="text-xl font-medium mb-4 text-gray-800">Preview</h3>
                <div className="bg-gray-900 rounded-lg overflow-hidden shadow-lg">
                  <video
                    ref={videoRef}
                    src={recordedUrl}
                    controls
                    className="w-full h-auto max-h-96"
                  />
                </div>
                
                <div className="flex justify-center mt-6 space-x-4">
                  <button
                    onClick={downloadRecording}
                    className="bg-gradient-to-r from-green-500 to-green-600 hover:from-green-600 hover:to-green-700 text-white font-medium py-3 px-6 rounded-lg flex items-center shadow-md transition-all duration-300 transform hover:scale-105"
                  >
                    <svg className="w-5 h-5 mr-2" fill="currentColor" viewBox="0 0 20 20">
                      <path fillRule="evenodd" d="M3 17a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm3.293-7.707a1 1 0 011.414 0L9 10.586V3a1 1 0 112 0v7.586l1.293-1.293a1 1 0 111.414 1.414l-3 3a1 1 0 01-1.414 0l-3-3a1 1 0 010-1.414z" clipRule="evenodd" />
                    </svg>
                    Download
                  </button>
                </div>
                
                {uploadStatus === 'uploading' && (
                  <div className="mt-4 p-3 bg-blue-100 text-blue-800 rounded-md text-center flex items-center justify-center animate-fade-in">
                    <svg className="animate-spin -ml-1 mr-2 h-5 w-5 text-blue-800" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                    </svg>
                    Uploading to cloud...
                  </div>
                )}
                
                {uploadStatus === 'success' && (
                  <div className="mt-4 p-3 bg-green-100 text-green-800 rounded-md text-center flex items-center justify-center animate-fade-in">
                    <svg className="w-5 h-5 mr-2" fill="currentColor" viewBox="0 0 20 20">
                      <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                    </svg>
                    Recording uploaded successfully!
                  </div>
                )}
                
                {uploadStatus === 'error' && (
                  <div className="mt-4 p-3 bg-red-100 text-red-800 rounded-md text-center flex items-center justify-center animate-fade-in">
                    <svg className="w-5 h-5 mr-2" fill="currentColor" viewBox="0 0 20 20">
                      <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
                    </svg>
                    Error uploading recording. Please try again.
                  </div>
                )}

                {uploadStatus === 'timeout' && (
                  <div className="mt-4 p-3 bg-yellow-100 text-yellow-800 rounded-md text-center flex items-center justify-center animate-fade-in">
                    <svg className="w-5 h-5 mr-2" fill="currentColor" viewBox="0 0 20 20">
                      <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm1-12a1 1 0 10-2 0v4a1 1 0 00.293.707l2.828 2.829a1 1 0 101.415-1.415L11 9.586V6z" clipRule="evenodd" />
                    </svg>
                    Upload took too long. Please check your connection and try again.
                  </div>
                )}
              </div>
            )}
            
            {/* Instructions */}
            {!recordedUrl && !recording && (
              <div className="bg-blue-50 p-5 rounded-lg border border-blue-200 animate-fade-in">
                <h3 className="font-medium text-blue-800 mb-3 flex items-center">
                  <svg className="w-5 h-5 mr-2" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z" clipRule="evenodd" />
                  </svg>
                  How to use:
                </h3>
                <ol className="list-decimal pl-5 text-blue-700 space-y-2">
                  <li>Click "Start Recording" to begin (Chrome browser recommended)</li>
                  <li>Select the browser tab or screen you want to record</li>
                  <li>Grant microphone permissions if prompted</li>
                  <li>Recording will automatically stop after 3 minutes or when you click "Stop"</li>
                  <li>Your recording will be automatically saved to the cloud</li>
                  <li>Download your recording or view it in the Library tab</li>
                </ol>
                <p className="mt-3 text-blue-600 font-medium">Note: HTTPS is required for screen recording in production.</p>
              </div>
            )}
          </div>
        ) : (
          <div className="bg-white rounded-xl shadow-md p-6 animate-fade-in-up">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-6">
              <div>
                <h2 className="text-2xl font-semibold text-gray-800">My Recordings</h2>
                <p className="text-gray-600">Access your previously saved recordings</p>
              </div>
              <button 
                onClick={fetchRecordings}
                disabled={loading}
                className="mt-3 sm:mt-0 bg-blue-100 hover:bg-blue-200 text-blue-700 font-medium py-2 px-4 rounded-lg flex items-center transition-colors duration-300 disabled:opacity-50"
              >
                <svg className={`w-4 h-4 mr-2 ${loading ? 'animate-spin' : ''}`} fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M4 2a1 1 0 011 1v2.101a7.002 7.002 0 0111.601 2.566 1 1 0 11-1.885.666A5.002 5.002 0 005.999 7H9a1 1 0 010 2H4a1 1 0 01-1-1V3a1 1 0 011-1zm.008 9.057a1 1 0 011.276.61A5.002 5.002 0 0014.001 13H11a1 1 0 110-2h5a1 1 0 011 1v5a1 1 0 11-2 0v-2.101a7.002 7.002 0 01-11.601-2.566 1 1 0 01.61-1.276z" clipRule="evenodd" />
                </svg>
                {loading ? 'Refreshing...' : 'Refresh'}
              </button>
            </div>
            
            {loading && recordingsList.length === 0 ? (
              <div className="text-center py-16">
                <div className="inline-block animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-500 mb-4"></div>
                <p className="text-gray-500">Loading your recordings...</p>
              </div>
            ) : recordingsList.length === 0 ? (
              <div className="text-center py-10 text-gray-500 animate-fade-in">
                <svg className="mx-auto h-16 w-16 text-gray-300 mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
                <p className="text-lg font-medium">No recordings yet</p>
                <p className="mt-1">Record something to see it here</p>
                <button 
                  onClick={() => setActiveTab('record')}
                  className="mt-4 text-blue-600 hover:text-blue-800 font-medium flex items-center justify-center transition-colors duration-300"
                >
                  <svg className="w-5 h-5 mr-1" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
                  </svg>
                  Create your first recording
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {recordingsList.map(recording => (
                  <div key={recording.id} className="border border-gray-200 rounded-lg overflow-hidden hover:shadow-md transition-all duration-300 transform hover:-translate-y-1">
                    <div className="bg-gradient-to-br from-blue-500 to-indigo-600 h-40 flex items-center justify-center relative">
                      <svg className="w-12 h-12 text-white opacity-80" fill="currentColor" viewBox="0 0 20 20">
                        <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM9.555 7.168A1 1 0 008 8v4a1 1 0 001.555.832l3-2a1 1 0 000-1.664l-3-2z" clipRule="evenodd" />
                      </svg>
                      <div className="absolute bottom-2 right-2 bg-black bg-opacity-70 text-white text-xs px-2 py-1 rounded">
                        {formatFileSize(recording.filesize)}
                      </div>
                    </div>
                    <div className="p-4">
                      <h3 className="font-medium text-gray-800 truncate" title={recording.filename}>
                        {recording.filename}
                      </h3>
                      <p className="text-sm text-gray-500 mt-1">{formatDate(recording.createdAt)}</p>
                      <div className="flex mt-4 space-x-2">
                        <a 
                          href={`${API_URL}/api/recordings/${recording.id}`} 
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex-1 bg-blue-100 hover:bg-blue-200 text-blue-700 text-center py-2 px-3 rounded text-sm font-medium transition-colors duration-300"
                        >
                          Play
                        </a>
                        <button
                          onClick={() => handleDownload(recording.id, recording.filename)}
                          className="flex-1 bg-green-100 hover:bg-green-200 text-green-700 text-center py-2 px-3 rounded text-sm font-medium transition-colors duration-300"
                        >
                          Download
                        </button>
                        <button
                          onClick={() => deleteRecording(recording.id)}
                          disabled={deletingId === recording.id}
                          className="flex-1 bg-red-100 hover:bg-red-200 text-red-700 text-center py-2 px-3 rounded text-sm font-medium transition-colors duration-300 disabled:opacity-50"
                        >
                          {deletingId === recording.id ? (
                            <svg className="animate-spin h-4 w-4 mx-auto" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                            </svg>
                          ) : (
                            'Delete'
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {uploadStatus === 'deleted' && (
              <div className="mt-6 p-3 bg-green-100 text-green-800 rounded-md text-center flex items-center justify-center animate-fade-in">
                <svg className="w-5 h-5 mr-2" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM7 8a1 1 0 012 0v6a1 1 0 11-2 0V8zm5-1a1 1 0 00-1 1v6a1 1 0 102 0V8a1 1 0 00-1-1z" clipRule="evenodd" />
                </svg>
                Recording deleted successfully!
              </div>
            )}
          </div>
        )}
      </main>

      {/* Add custom animations to CSS */}
      <style>{`
        @keyframes fadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes fadeInUp {
          from { 
            opacity: 0;
            transform: translateY(20px);
          }
          to { 
            opacity: 1;
            transform: translateY(0);
          }
        }
        .animate-fade-in {
          animation: fadeIn 0.5s ease-out;
        }
        .animate-fade-in-up {
          animation: fadeInUp 0.5s ease-out;
        }
      `}</style>
    </div>
  );
}

export default App;