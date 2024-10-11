import React, { useState } from 'react';
import ReactQuill from 'react-quill';
import { Button, Col, Container, Row } from 'react-bootstrap';
import 'react-quill/dist/quill.snow.css';

import { useEditorWebSocket, saveToDocx } from '../configurations/QuillFunctions';
import { modules, formats } from '../configurations/QuillConfig';
import LetterForm from './LetterForm';


const LetterEditor = () => {
    const [editorContent, setEditorContent] = useState(''); // State to hold the editor's content

    // Use the custom hook for WebSocket connection and editor content handling
    const { handleChange } = useEditorWebSocket(setEditorContent);

    // Function to fill the editor with sample letter content
    const fillContent = (generatedContent) => {

        // Conditionally add conforme section if available
        let clientSection = "";
        if (generatedContent.client) {
            clientSection = `
                <p style="text-align: left;">At my instance:</p>
                <p style="text-align: left;">${generatedContent.client}</p>
                <p style="text-align: left;">${generatedContent.client_details}</p>

            `;
        }

        // Combine all parts into a single HTML string
        const content = `
            <p style="text-align: right;">${generatedContent.date}</p>
            <p style="text-align: left;"><strong>${generatedContent.opponent}</strong></p>
            <p style="text-align: left;">${generatedContent.opponent_details}</p>
            <p style="text-align: left;"><strong>RE: ${generatedContent.legal_concern}</strong></p>
            <p style="text-align: justify;">${generatedContent.concern}</p>
            <p style="text-align: right;">Truly yours,</p>
            <p style="text-align: right; 
            text-transform: uppercase;">
            <strong>${generatedContent.sender}</strong>
            </p>
            ${clientSection}
        `;

        setEditorContent(content.trim()); // Set the sample content in the editor
    };

    const clearContent = () => {
        setEditorContent(''); // Clear editor content
    };

    return (
        <>
            <Container className="my-4">
                <Row className="justify-content-center">
                    <Col md={8} 
                        className="p-4 bg-white border shadow-sm mb-3"
                        style={{ height: '100%', width: 'auto' }}
                    >
                        <ReactQuill
                            value={editorContent}
                            onChange={handleChange}
                            modules={modules}
                            formats={formats}
                            placeholder="Start typing your document..."
                            theme="snow"
                            style={{ height: '100%', width: '100%', maxWidth: '700px', border: 'none' }}
                        />
                    </Col>
                    <Col md={4}
                        className="px-2 d-flex flex-column align-items-stretch mx-3"
                    >
                        <Button
                            onClick={() => saveToDocx(editorContent)}
                            variant="primary"
                            className='mb-2'
                        >
                            Save
                        </Button>

                        <Button
                            onClick={clearContent}
                            variant="danger"
                            className='mb-2'
                        >
                            Clear
                        </Button>

                        <LetterForm fillContent={fillContent}/>
                    </Col>
                </Row>
            </Container>
        </>
    );
};

export default LetterEditor;