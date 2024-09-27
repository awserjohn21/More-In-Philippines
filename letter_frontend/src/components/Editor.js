import React, { useState, useEffect, useRef } from 'react';
import ReactQuill from 'react-quill';
import { Button } from 'react-bootstrap';
import 'react-quill/dist/quill.snow.css';
import io from 'socket.io-client';
import { saveAs } from 'file-saver';
import { Document, Packer, Paragraph, TextRun, AlignmentType } from 'docx';

// Configuration for the Quill editor toolbar
const modules = {
  toolbar: [
    [{ 'font': [] }, { 'size': [] }], // Font and size options
    [{ 'header': [1, 2, 3, false] }], // Header options
    [{ 'align': [] }], // Text alignment options
    ['bold', 'italic', 'underline', 'strike'], // Text formatting options
    [{ 'color': [] }, { 'background': [] }], // Text color and background color
    [{ 'list': 'ordered' }, { 'list': 'bullet' }], // Ordered and unordered lists
  ],
};

// Allowed formats in the editor
const formats = [
  'font', 'size', 'header', // Font, size, and header formatting
  'align', // Text alignment
  'bold', 'italic', 'underline', 'strike', // Bold, italic, underline, and strike-through formatting
  'color', 'background', // Text color and background color
  'list', 'bullet', // Ordered and unordered lists
];

const Editor = () => {
  const [editorContent, setEditorContent] = useState(''); // State to hold the editor's content
  const socketRef = useRef(null); // Reference to store the WebSocket connection

  useEffect(() => {
    // Establish a WebSocket connection to the server
    socketRef.current = io('http://192.168.1.119:4000'); // Connect to the WebSocket server (update the IP address accordingly)

    // Listen for content updates from the server
    socketRef.current.on('editorContent', (content) => {
      setEditorContent(content); // Update the editor content based on incoming data
    });

    // Disconnect the WebSocket when the component unmounts
    return () => {
      socketRef.current.disconnect();
    };
  }, []);

  // Handle content change in the editor
  const handleChange = (content) => {
    setEditorContent(content); // Update the editor content locally

    // Send updated content to the WebSocket server
    if (socketRef.current) {
      socketRef.current.emit('editorContent', content);
    }
  };

  // Convert HTML content from the editor into paragraphs for the docx file
  const convertHtmlToDocxParagraphs = (html) => {
    const tempDiv = document.createElement('div'); // Temporary div to hold HTML content
    tempDiv.innerHTML = html; // Insert HTML content into the div

    const paragraphs = []; // Array to store Paragraph objects for the docx file

    // Loop through child nodes and convert them to docx Paragraphs
    tempDiv.childNodes.forEach((node) => {
      if (node.nodeName === 'P' || node.nodeName === 'DIV') {
        const children = [];

        // Loop through child nodes and handle formatting (bold, italic, underline, etc.)
        node.childNodes.forEach((childNode) => {
          if (childNode.nodeType === Node.TEXT_NODE) {
            children.push(new TextRun(childNode.nodeValue)); // Handle plain text
          } 
          else if (childNode.nodeName === 'B' || childNode.nodeName === 'STRONG') {
            children.push(new TextRun({
              text: childNode.innerText,
              bold: true, // Handle bold text
            }));
          } 
          else if (childNode.nodeName === 'I') {
            children.push(new TextRun({
              text: childNode.innerText,
              italics: true, // Handle italic text
            }));
          } 
          else if (childNode.nodeName === 'U') {
            children.push(new TextRun({
              text: childNode.innerText,
              underline: {}, // Handle underlined text
            }));
          } 
          else if (childNode.nodeName === 'SPAN' && childNode.style.fontSize) {
            children.push(new TextRun({
              text: childNode.innerText,
              size: parseInt(childNode.style.fontSize, 10) * 2, // Convert font size from px to half-points
            }));
          }
        });

        // Handle text alignment (left, right, center, justified)
        let alignment = AlignmentType.LEFT; // Default alignment is left
        if (node.style.textAlign) {
          switch (node.style.textAlign) {
            case 'center':
              alignment = AlignmentType.CENTER;
              break;
            case 'right':
              alignment = AlignmentType.RIGHT;
              break;
            case 'justify':
              alignment = AlignmentType.JUSTIFIED;
              break;
            default:
              alignment = AlignmentType.LEFT;
          }
        } 
        else if (node.classList.contains('ql-align-center')) {
          alignment = AlignmentType.CENTER;
        } 
        else if (node.classList.contains('ql-align-right')) {
          alignment = AlignmentType.RIGHT;
        } 
        else if (node.classList.contains('ql-align-justify')) {
          alignment = AlignmentType.JUSTIFIED;
        }

        // Add the paragraph with the formatted text and alignment
        paragraphs.push(new Paragraph({
          children,
          alignment: alignment,
        }));
      }
    });
    
    return paragraphs; // Return the array of Paragraphs
  };

  // Save the editor content as a .docx file
  const saveToDocx = () => {
    const doc = new Document({
      sections: [{
        properties: {},
        children: convertHtmlToDocxParagraphs(editorContent), // Convert HTML content to paragraphs for the Word document
      }],
    });

    // Save the generated docx file
    Packer.toBlob(doc).then(blob => {
      saveAs(blob, "output.docx"); // Save the file as output.docx
    }).catch(err => {
      console.error('Error saving document:', err); // Log any errors during saving
    });
  };

  // Function to fill the editor with sample letter content
  const fillSampleContent = () => {
    // JSON object containing sample letter data
    const generatedLetter = {
      date: "September 26, 2024",
      recipient_name: "John Doe",
      recipient_details: "Software Engineer\nTech Corp\n1234 Main Street, City, Country",
      subject_of_letter: "Sample Letter",
      content_of_letter: `
        Dear Mr. Doe,

        I hope this letter finds you well. I am writing to express our gratitude for your continued dedication and excellent work at Tech Corp.

        Your recent contributions to the software development team have significantly advanced the company's projects, and we have received positive feedback from both your colleagues and clients.

        Your ability to manage complex tasks efficiently and collaborate seamlessly with other departments is commendable. We are confident that your skills and leadership will continue to play a crucial role in the future success of the organization.

        As we look forward to the upcoming project phase, we would like to offer you additional opportunities for professional growth. We are considering you for a lead developer role, which would involve overseeing a small team of engineers and taking ownership of key project deliverables.

        Please let us know if you are open to discussing this exciting opportunity in more detail.

        Thank you once again for your dedication and hard work. We are proud to have you as a part of our team, and we look forward to your continued success at Tech Corp.
      `,
      closing: "Atty. main-dev main-dev",
      conforme: "Atty. Nica Rebadomia"
    }

    // Split recipient details into paragraphs
    const recipient_split = generatedLetter.recipient_details
      .trim()
      .split('\n')
      .map(line => line.trim())
      .filter(line => line)
      .join('</p><p style="text-align: left;">')

    // Split the letter content into justified paragraphs
    const letterParagraphs = generatedLetter.content_of_letter
        .trim()
        .split('\n')
        .map(line => line.trim())
        .filter(line => line)
        .join('</p><p style="text-align: justify;">');

    // Conditionally add conforme section if available
    let conformeSection = "";
    if (generatedLetter.conforme) {
      conformeSection = `
        <p style="text-align: left;">At my instance:</p>
        <p style="text-align: left;">${generatedLetter.conforme}</p>
      `;
    }

    // Combine all parts into a single HTML string
    const sampleContent = `
      <p style="text-align: right;">${generatedLetter.date}</p>
      <p style="text-align: left;"><strong>${generatedLetter.recipient_name}</strong></p>
      <p style="text-align: left;">${recipient_split}</p>
      <p style="text-align: left;"><strong>RE: ${generatedLetter.subject_of_letter}</strong></p>
      <p style="text-align: justify;">${letterParagraphs}</p>
      <p style="text-align: right;">Truly yours,</p>
      <p style="text-align: right; 
        text-transform: uppercase;">
        <strong>${generatedLetter.closing}</strong>
      </p>
      ${conformeSection}
    `;
    
    setEditorContent(sampleContent.trim()); // Set the sample content in the editor
  };

  const clearContent = () => {
    setEditorContent(''); // Clear editor content
  };

  return (
    <>
      <div className="container my-4">
        <div className="row justify-content-center">
          <div 
            className="col-8 p-4 bg-white border shadow-sm"
            style={{width: '100%', height: '100%'}}
            >
            <ReactQuill
              value={editorContent}
              onChange={handleChange}
              modules={modules}
              formats={formats}
              placeholder="Start typing your document..."
              theme="snow"
              style={{ height: '100%', width: '100%', border: 'none' }}
            />
          </div>
          <div className="col-4 px-2 d-flex flex-column m-3">
            <Button
                onClick={saveToDocx}
                variant="primary"
                className="mb-2"
              >
                Save
            </Button>

            <Button
                onClick={fillSampleContent}
                variant="success"
                className="mb-2"
              >
                Generate
            </Button>

            <Button
                onClick={clearContent}
                variant="danger"
                className="mb-2"
            >
                Clear
            </Button>
          </div>
        </div>
      </div>
      
    </>
  );
};

export default Editor;