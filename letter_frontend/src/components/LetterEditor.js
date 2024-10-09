import React, { useState } from 'react';
import ReactQuill from 'react-quill';
import { Button } from 'react-bootstrap';
import 'react-quill/dist/quill.snow.css';

import { useEditorWebSocket, saveToDocx } from '../configurations/QuillFunctions';
import { modules, formats } from '../configurations/QuillConfig';
import LetterForm from './LetterForm';


const LetterEditor = () => {
    const [editorContent, setEditorContent] = useState(''); // State to hold the editor's content

    // Use the custom hook for WebSocket connection and editor content handling
    const { handleChange } = useEditorWebSocket(setEditorContent);

    // Function to fill the editor with sample letter content
    const fillContent = (generatedLetter) => {

        // Conditionally add conforme section if available
        let clientSection = "";
        if (generatedLetter.client) {
            clientSection = `
                <p style="text-align: left;">At my instance:</p>
                <p style="text-align: left;">${generatedLetter.client}</p>
                <p style="text-align: left;">${generatedLetter.client_details}</p>

            `;
        }

        // Combine all parts into a single HTML string
        const sampleContent = `
            <p style="text-align: right;">${generatedLetter.date}</p>
            <p style="text-align: left;"><strong>${generatedLetter.opponent}</strong></p>
            <p style="text-align: left;">${generatedLetter.opponent_details}</p>
            <p style="text-align: left;"><strong>RE: ${generatedLetter.legal_concern}</strong></p>
            <p style="text-align: justify;">${generatedLetter.concern}</p>
            <p style="text-align: right;">Truly yours,</p>
            <p style="text-align: right; 
            text-transform: uppercase;">
            <strong>${generatedLetter.sender}</strong>
            </p>
            ${clientSection}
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
                            onClick={() => saveToDocx(editorContent)}
                            variant="primary"
                            className="mb-2"
                        >
                            Save
                        </Button>

                        <Button
                            onClick={clearContent}
                            variant="danger"
                            className="mb-2"
                        >
                            Clear
                        </Button>

                        <LetterForm fillContent={fillContent}/>
                    </div>
                </div>
            </div>

        </>
    );
};

export default LetterEditor;