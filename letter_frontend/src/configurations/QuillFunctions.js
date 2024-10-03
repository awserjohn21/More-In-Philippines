import { useRef, useEffect } from 'react';
import io from 'socket.io-client';
import { saveAs } from 'file-saver';
import { Document, Packer, Paragraph, TextRun, AlignmentType } from 'docx';

// WebSocket and editor content handling
export const useEditorWebSocket = (setEditorContent) => {
    const socketRef = useRef(null);

    useEffect(() => {
        socketRef.current = io('http://192.168.1.136:4000'); // WebSocket connection
        socketRef.current.on('editorContent', (content) => setEditorContent(content)); // Update content

        return () => socketRef.current.disconnect(); // Cleanup on unmount
    }, [setEditorContent]);

    const handleChange = (content) => {
        setEditorContent(content);
        if (socketRef.current) {
            socketRef.current.emit('editorContent', content); // Send content to server
        }
    };

    return { handleChange };
};

// Convert HTML to docx paragraphs
export const convertHtmlToDocxParagraphs = (html) => {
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
                } else if (childNode.nodeName === 'B' || childNode.nodeName === 'STRONG') {
                    children.push(new TextRun({
                        text: childNode.innerText,
                        bold: true, // Handle bold text
                    }));
                } else if (childNode.nodeName === 'I') {
                    children.push(new TextRun({
                        text: childNode.innerText,
                        italics: true, // Handle italic text
                    }));
                } else if (childNode.nodeName === 'U') {
                    children.push(new TextRun({
                        text: childNode.innerText,
                        underline: {}, // Handle underlined text
                    }));
                } else if (childNode.nodeName === 'SPAN' && childNode.style.fontSize) {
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
            } else if (node.classList.contains('ql-align-center')) {
                alignment = AlignmentType.CENTER;
            } else if (node.classList.contains('ql-align-right')) {
                alignment = AlignmentType.RIGHT;
            } else if (node.classList.contains('ql-align-justify')) {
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

// Save content as docx
export const saveToDocx = (editorContent) => {
    const doc = new Document({
        sections: [{
            properties: {},
            children: convertHtmlToDocxParagraphs(editorContent),
        }],
    });

    Packer.toBlob(doc).then(blob => {
        saveAs(blob, "letter.docx");
    }).catch(err => {
        console.error('Error saving document:', err);
    });
};
