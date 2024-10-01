import React, { useState, useEffect, useRef } from 'react';
import ReactQuill from 'react-quill';
import { Button } from 'react-bootstrap';
import 'react-quill/dist/quill.snow.css';
import io from 'socket.io-client';
import { saveAs } from 'file-saver';
import { Document, Packer } from 'docx';

import { convertHtmlToDocxParagraphs } from './HtmlToDocx';
import LetterForm from './LetterForm';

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

    // Save the editor content as a .docx file
    const saveToDocx = () => {
        const doc = new Document({
            sections: [{
                properties: {},
                children: convertHtmlToDocxParagraphs(editorContent), // Convert HTML content to paragraphs for the Word docume nt
            }],
        });

        // Save the generated docx file
        Packer.toBlob(doc).then(blob => {
            saveAs(blob, "letter.docx"); // Save the file as letter.docx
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
            recipient_details: "Software Engineer\nTech Corp\n1234 Main Street\nCity, Country",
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

                        <LetterForm/>
                    </div>
                </div>
            </div>

        </>
    );
};

export default Editor;